import assert from 'node:assert/strict'
import test from 'node:test'
import { AnimationClip, AnimationMixer, Bone, Group, Quaternion } from 'three'
import { Protagonist } from '../src/layers/protagonist.js'
import { PlayerFeet } from '../src/layers/player-feet.js'

function actor () {
  const player = new Protagonist({ scene:new Group() })
  player.model = new Group()
  player.group.add(player.model)
  player.chest = new Bone()
  player.model.add(player.chest)
  player.mixer = new AnimationMixer(player.model)
  player.actions = {}
  for (const [name, seconds] of [['Idle',4], ['Walk',.94], ['Run',2/2.9]]) {
    player.actions[name] = player.mixer.clipAction(new AnimationClip(name,seconds,[]))
  }
  player.natural = { Walk:1.5, Run:3.4 }
  player.profile = { locomotion:{ support:{ Walk:[[.5],[0]],Run:[[.5],[0]] } } }
  const step = (speed,heading=0,dt=1/60) => {
    const gait = speed===0 ? 'Idle' : speed<2.5 ? 'Walk' : 'Run'
    player.update({dt,visitor:{body:{gait,speed,x:0,z:0,feet:0,heading,onStreet:true}}})
  }
  return {player, step}
}

test('pure clips follow distance uniformly, including wraps and pause', () => {
  for (const [name,speed] of [['Walk',1.45],['Run',3.5]]) {
    const { player,step } = actor()
    const action = player.actions[name]
    for (let i=1;i<=240;i++) {
      step(speed)
      const time = (i/60*speed/player.natural[name])%action.getClip().duration
      assert.ok(Math.abs(action.time-time)<1e-10)
      assert.equal(action.getEffectiveWeight(),1)
    }
    const phase = player.phase
    step(speed,1,0)
    assert.equal(player.phase,phase)
  }
})

test('reversing a transition conserves total weight and bank decays without accumulating', () => {
  const {player,step} = actor()
  step(1.5)
  for (const speed of [3.4,3.4,3.4,1.5,2.4,3.4]) {
    const previous = player.running
    step(speed,.8)
    assert.ok(Math.abs(previous-player.running)<.09)
    assert.ok(Math.abs(Object.values(player.actions).reduce((w,a)=>w+a.getEffectiveWeight(),0)-1)<1e-6)
    assert.ok(Math.abs(player.bank)<=.087)
  }
  assert.ok(Math.abs(player.bank)>.01)
  for (let i=0;i<120;i++) step(0,.8)
  assert.ok(player.chest.quaternion.angleTo(new Quaternion())<1e-5)
})

test('idle skips all probes, flat ground never solves and a step correction is reversible', () => {
  const model = new Group()
  const [hip,knee,foot] = ['hip','knee','foot'].map(name=>Object.assign(new Bone(),{name}))
  hip.position.y = .89
  knee.position.y = foot.position.y = -.4
  model.add(hip); hip.add(knee); knee.add(foot)
  const placement = new PlayerFeet(model,[{bones:['hip','knee','foot'],heel:[0,-.1,-.05],toe:[0,-.1,.16]}])
  placement.update({gait:'Idle'},1/60,()=>assert.fail('queried while idle'))
  const body = {gait:'Walk',heading:Math.PI/2,feet:0}
  placement.update(body,1/60,()=>0)
  assert.equal(placement.corrections.length,0)
  placement.update(body,1/60,(_x,z)=>z>0?.13:0)
  assert.ok(Math.abs(knee.quaternion.x)>.1)
  placement.restore()
  for (const bone of [hip,knee,foot]) assert.ok(bone.quaternion.equals(new Quaternion()))
})

test('left-first recordings stay continuous through both blend boundaries', () => {
  const { player, step } = actor()
  player.profile.locomotion.support = { Walk:[[0],[.5]], Run:[[0],[.5]] }
  step(1.5)
  for (const speed of [...Array(18).fill(3.4), ...Array(18).fill(1.5)]) {
    const phase = player.phase
    step(speed)
    for (const name of ['Walk','Run']) {
      const action = player.actions[name]
      const delta = (action.time/action.getClip().duration-phase+1)%1
      assert.ok(delta > 0 && delta < .05)
    }
  }
})
