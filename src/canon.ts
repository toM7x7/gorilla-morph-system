import {Matrix4,Quaternion,Vector3,type Bone,type Object3D,type Skeleton,type SkinnedMesh} from 'three'
import {authoringRig} from './pose-lib/authoring/rig.mjs'
import {rigScope} from './pose-lib/adapters/xrift.mjs'
import {prepareRig,type HumanoidRig,type PreparedRig} from './pose-lib/vendor/render-pose.mjs'
import type {Info} from './henshin/reader'

/**
 * A body at rest, read from its bind matrices, in a space where it stands on y=0 over the origin.
 *
 * Most avatars are exported that way already (c is then the identity). Some are not: a skin may be bound in a space
 * of its own, shifted from the place where the avatar stands (seen on a small cat avatar: everything 0.3 m lower and
 * 0.1 m to the side), and then heights measured from the bind matrices alone say nothing about the floor. There the
 * floor is the lowest point of the skin.
 */
export interface Canon{rig:PreparedRig;info:Info;/** from the bind space of the body's skeleton to that space */c:Matrix4}
const UP=new Vector3(0,1,0)
const cache=new WeakMap<Skeleton,Canon>()

/** from another skeleton's bind space to this one's, through a bone both have (null: none) */
export function bindBetween(to:Skeleton,from:Skeleton):Matrix4|null{
 if(to===from)return new Matrix4()
 const at=new Map(to.bones.map((b,i)=>[b,i]))
 for(let i=0;i<from.bones.length;i++){
  const j=at.get(from.bones[i])
  if(j!==undefined)return to.boneInverses[j].clone().invert().multiply(from.boneInverses[i])
 }
 return null
}

export function canon(raw:HumanoidRig):Canon{
 let k=cache.get(raw.skeleton)
 if(!k){k=measure(raw);cache.set(raw.skeleton,k)}
 return k
}

function measure(raw:HumanoidRig):Canon{
 const first=prepareRig(raw),b=raw.bones,c=new Matrix4()
 const at=(bone:Bone,out=new Vector3())=>out.setFromMatrixPosition(first.restWorld.get(bone)!)
 const up=new Vector3(0,1,0).applyQuaternion(first.restBasis)
 if(up.angleTo(UP)>0.5)c.makeRotationFromQuaternion(first.restBasis.clone().invert())
 const leg=at(b.leftUpperLeg).distanceTo(at(b.leftLowerLeg))+at(b.leftLowerLeg).distanceTo(at(b.leftFoot))
 const hips=at(b.hips).applyMatrix4(c),foot=Math.min(at(b.leftFoot).applyMatrix4(c).y,at(b.rightFoot).applyMatrix4(c).y)
 const usual=foot>-1e-4&&foot<leg*0.25&&Math.abs(hips.x)<leg*0.1&&Math.abs(hips.z)<leg*0.4
 if(!usual){
  const floor=lowest(raw,c),y=floor===null||foot-floor<0||foot-floor>leg*1.5?foot-leg*0.09:floor
  c.premultiply(new Matrix4().makeTranslation(-hips.x,-y,-hips.z))
 }
 const inv=c.clone().invert()
 const skeleton={bones:raw.skeleton.bones,boneInverses:raw.skeleton.boneInverses.map(m=>m.clone().multiply(inv))} as unknown as Skeleton
 const rig=prepareRig({...raw,skeleton}),info=authoringRig(rig) as unknown as Info
 if(!usual){
  const y=(bone:Bone)=>new Vector3().setFromMatrixPosition(rig.restWorld.get(bone)!).y
  info.soleY=0;info.hipHeight=y(b.hips);info.ankleHeight=Math.min(y(b.leftFoot),y(b.rightFoot))
 }
 return {rig,info,c}
}

function lowest(raw:HumanoidRig,c:Matrix4):number|null{
 let low=Infinity
 const v=new Vector3(),m=new Matrix4()
 rigScope(raw).traverse((o:Object3D)=>{
  const s=o as SkinnedMesh
  if(!s.isSkinnedMesh)return
  const to=bindBetween(raw.skeleton,s.skeleton),pos=s.geometry.getAttribute('position')
  if(!to||!pos)return
  m.copy(c).multiply(to).multiply(s.bindMatrix)
  const step=Math.max(1,Math.floor(pos.count/20000))
  for(let i=0;i<pos.count;i+=step)low=Math.min(low,v.fromBufferAttribute(pos,i).applyMatrix4(m).y)
 })
 return Number.isFinite(low)?low:null
}

/** the turn that lays one rest direction on another (bodies do not all hold their arms the same way at rest) */
export function between(from:Vector3,to:Vector3){return new Quaternion().setFromUnitVectors(from,to)}
