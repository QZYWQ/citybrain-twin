import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Vector3 } from 'three'
import { WalkController } from '../src/engine/walk.js'
import { alignedRunPhase } from '../src/layers/protagonist.js'

const dt = 1/60
const closeTo = (value, want) => assert.ok(Math.abs(value-want)<1e-8, `${value} != ${want}`)
const flat = {
  standNear: (x,z) => ({x,z}),
  heightAt: () => 0,
  clearance: () => Infinity,
  collide: (_x,_z,x,z) => ({x:Math.min(x,2),z}),
}
const start = () => {
  const rig = {
    _motion: {forward:1,right:0,fast:false},
    camera:{position:new Vector3(),lookAt() {}},
    controls:{target:new Vector3()},
  }
  const walker=new WalkController(flat,{third:true,groundedGait:true})
  walker.place(rig,0,0,0)
  return {rig,walker,step(times=1) { for(let i=0;i<times;i++) walker.update(dt,rig) }}
}

test('captured gait accelerates and reports the speed actually permitted by a wall',()=>{
  const {step,walker}=start()
  step()
  assert.ok(walker.speed>0 && walker.speed<.25)
  step(20)
  closeTo(walker.body.speed,1.5)
  step(120)
  closeTo(walker.x,2)
  closeTo(walker.body.speed,0)
  assert.equal(walker.body.gait,'Idle')
})

test('reverse input brakes before stepping in the next direction and keeps the camera yaw',()=>{
  const {step,rig,walker}=start()
  // Run in open space toward -X before reversing.
  walker.place(rig,0,0,Math.PI)
  rig._motion.fast=true
  step(35)
  closeTo(walker.speed,3.4)
  const before=walker.x
  rig._motion.forward=-1
  step()
  assert.ok(walker.x<before)
  assert.ok(walker.speed<3.4)
  closeTo(walker.heading,Math.PI)
  step(54)
  assert.ok(walker.x>before)
  closeTo(Math.sin(walker.heading),0)
  closeTo(Math.cos(walker.heading),1)
  closeTo(walker.yaw,Math.PI)
})

test('walk and run mix at the same foot touchdown without opposing single supports', () => {
  const walk = [[.505, .584, .955, 1.03], [.984, 1.076, 1.465, 1.586]]
  const run = [[.49, .56, .69, .78], [.97, 1.04, 1.16, 1.267]]
  const stance = (events, phase) => events.reduce((bits, [start,,,end], i) => {
    const wrapped = phase < start ? phase + 1 : phase
    return wrapped < end ? bits | (1 << i) : bits
  }, 0)

  for (const side of [0, 1]) closeTo(alignedRunPhase(walk[side][0], walk, run), run[side][0])
  assert.equal(stance(walk, .98), 1)
  assert.equal(stance(run, .98), 2)
  for (let i = 0; i < 1000; i++) {
    const phase = i / 1000
    const mapped = alignedRunPhase(phase, walk, run)
    const next = alignedRunPhase((i + 1) / 1000, walk, run)
    assert.ok((next - mapped + 1) % 1 < .002, 'run phase must advance continuously')
    const left = stance(walk, phase)
    const right = stance(run, mapped)
    assert.ok(left !== 1 || right !== 2)
    assert.ok(left !== 2 || right !== 1)
  }
})

test('an unblended clip advances uniformly even when the recording begins on the left foot', () => {
  const events = [[0], [47/92]]
  const master = [[1-47/92], [0]]
  for (let i=0; i<240; i++) {
    const current = alignedRunPhase(i/240, master, events)
    const next = alignedRunPhase((i+1)/240, master, events)
    closeTo((next-current+1)%1, 1/240)
  }
})
