import test from 'node:test'
import assert from 'node:assert/strict'
import { AnimationClip, Bone, Group } from 'three'
import { describePlayerModel } from '../src/layers/protagonist.js'

function fixture (extras) {
  const scene = new Group()
  for (const name of ['FootL', 'foot_l', 'foot_r']) {
    const bone = new Bone()
    bone.name = name
    scene.add(bone)
  }
  return {
    scene,
    animations: ['Idle', 'Walk', 'Run'].map(name => new AnimationClip(name, 1, [])),
    parser: { json: { asset: { extras } } },
  }
}

test('candidate rig names are explicit and independent of the stock rig', () => {
  const asset = fixture({ citybrainPlayer: { feet: ['foot_l', 'foot_r'] } })
  assert.deepEqual(describePlayerModel(asset).feet.map(b => b.name), ['foot_l', 'foot_r'])
  assert.equal(describePlayerModel(fixture()).feet[0].name, 'FootL')
})

test('invalid model identity, motion or foot bones cannot become a loaded player', () => {
  assert.throws(() => describePlayerModel(fixture(), { requiredProfile: true }), /profile/)
  const asset = fixture({ citybrainPlayer: { feet: ['foot_l', 'missing'] } })
  assert.throws(() => describePlayerModel(asset), /missing/)
  asset.animations.pop()
  assert.throws(() => describePlayerModel(asset), /Run/)
})

test('two-joint foot placement reaches a planted ankle and preserves the requested orientation', async () => {
  const { Quaternion, Vector3 } = await import('three')
  const { placeLeg } = await import('../src/layers/player-feet.js')
  const hip = new Bone()
  const knee = new Bone()
  const ankle = new Bone()
  hip.position.y = 0.9
  knee.position.set(0, -0.4, 0.11)
  ankle.position.set(0, -0.38, -0.12)
  new Group().add(hip)
  hip.add(knee)
  knee.add(ankle)
  hip.updateMatrixWorld(true)
  const target = new Vector3(0.12, 0.18, 0.25)
  const rotation = new Quaternion().setFromAxisAngle(new Vector3(0,1,0), 0.44)
  placeLeg(hip, knee, ankle, target, rotation)
  assert.ok(ankle.getWorldPosition(new Vector3()).distanceTo(target) < 1e-6)
  assert.ok(ankle.getWorldQuaternion(new Quaternion()).angleTo(rotation) < 1e-6)
})

test('captured foot placement carries the knee bend plane when the ankle shifts sideways', async () => {
  const { Quaternion, Vector3 } = await import('three')
  const { placeLeg } = await import('../src/layers/player-feet.js')
  const hip = new Bone()
  const knee = new Bone()
  const ankle = new Bone()
  knee.position.set(0, -.38, .17)
  ankle.position.set(0, -.38, -.17)
  new Group().add(hip)
  hip.add(knee)
  knee.add(ankle)
  hip.updateMatrixWorld(true)
  const oldAxis = ankle.getWorldPosition(new Vector3()).normalize()
  const target = new Vector3(.17, -.65, .08)
  const newAxis = target.clone().normalize()
  const originalPole = new Vector3(0,0,1)
  const rotation = new Quaternion().setFromAxisAngle(new Vector3(0,1,0),.1)
  const transported = originalPole.applyQuaternion(new Quaternion().setFromUnitVectors(oldAxis,newAxis))
  const pole = () => {
    const bend = knee.getWorldPosition(new Vector3())
    return bend.addScaledVector(newAxis,-bend.dot(newAxis)).normalize()
  }

  placeLeg(hip,knee,ankle,target,rotation)
  assert.ok(pole().angleTo(transported) > .1)
  hip.quaternion.identity()
  knee.quaternion.identity()
  ankle.quaternion.identity()
  hip.updateMatrixWorld(true)
  placeLeg(hip,knee,ankle,target,rotation,true)
  assert.ok(pole().angleTo(transported) < 1e-6)
  assert.ok(ankle.getWorldPosition(new Vector3()).distanceTo(target) < 1e-6)
  assert.ok(ankle.getWorldQuaternion(new Quaternion()).angleTo(rotation) < 1e-6)
})

test('a sampled knee pole recovers a straight capture when fitting a reachable ankle', async () => {
  const { Quaternion, Vector3 } = await import('three')
  const { placeLeg } = await import('../src/layers/player-feet.js')
  const hip = new Bone()
  const knee = new Bone()
  const ankle = new Bone()
  knee.position.y = -.38
  ankle.position.y = -.38
  new Group().add(hip)
  hip.add(knee)
  knee.add(ankle)

  const target = new Vector3(0,-.73,0)
  const rotation = new Quaternion()
  placeLeg(hip,knee,ankle,target,rotation,true,new Vector3(0,0,1))
  assert.ok(knee.getWorldPosition(new Vector3()).z > .09)
  assert.ok(ankle.getWorldPosition(new Vector3()).distanceTo(target) < 1e-6)
  assert.ok(ankle.getWorldQuaternion(new Quaternion()).angleTo(rotation) < 1e-6)
})

test('a shoe stepping onto a higher surface clears it with both sole samples', async () => {
  const { Vector3 } = await import('three')
  const { PlayerFeet } = await import('../src/layers/player-feet.js')
  const model = new Group()
  const hip = new Bone()
  const knee = new Bone()
  const ankle = new Bone()
  hip.name = 'hip'; knee.name = 'knee'; ankle.name = 'ankle'
  hip.position.y = 0.91
  knee.position.set(0, -0.4, 0.11)
  ankle.position.set(0, -0.4, -0.11)
  model.add(hip); hip.add(knee); knee.add(ankle)
  model.updateMatrixWorld(true)
  const feet = new PlayerFeet(model,[{ bones:['hip','knee','ankle'], heel:[0,-0.10,-0.05], toe:[0,-0.10,0.15] }])
  feet.update({ x:0,z:0,heading:0,gait:'Walk' },1/60,(_x,z)=>z>0.06?0.18:0)
  assert.ok(ankle.localToWorld(new Vector3(0,-0.10,0.15)).y>=0.18)
})
