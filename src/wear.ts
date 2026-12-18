import {Matrix4,Quaternion,Vector3,type Bone,type Scene} from 'three'
import {AvatarReader,type AvatarReading,type Wearer,type WornBody} from './henshin/reader'
import {between} from './canon'
import {keyBones,restYaw,type Look,type Puppet} from './look'

/**
 * その姿になる（変身の体の側）。The avatar half is henshin/reader.ts, shared with 村人A and the others.
 *
 * Unlike those bodies this one is a person too, so it is given the wearer's own movements: every bone turns from its
 * rest as much as the same bone of the wearer's avatar has (walking, sitting, emotes, VR hands and fingers).
 * Everyone sees it at the size it has on its owner. Through the wearer's own eyes it is scaled so that its eyes are
 * at the avatar's eye height, with its head folded away.
 */
const Y=new Vector3(0,1,0),p=new Vector3(),s=new Vector3(),hips=new Vector3(),head=new Vector3(),v=new Vector3()
const q=new Quaternion()

class PuppetBody implements WornBody{
 private shared=new Matrix4();private ownM=new Matrix4();private own=false
 private from:AvatarReading['rig']|null=null
 private keys=new Map<string,{bone:Bone;undo:Quaternion}>()
 private torso:{bone:Bone;undo:Quaternion}[]=[]
 readonly measured={heading:0,scale:1,own:false}
 constructor(private scene:Scene,readonly puppet:Puppet){}
 /** how a bone has turned from its rest in the world = its rotation now, times this */
 private read(r:AvatarReading){
  if(this.from===r.rig)return
  this.from=r.rig
  const {keys,torso}=keyBones(r.rig,r.info),face=new Quaternion().setFromAxisAngle(Y,restYaw(r.rig))
  const entry=(bone:Bone)=>({bone,undo:r.rig.restRotations.get(bone)!.clone().invert().multiply(face)})
  this.keys.clear()
  for(const [k,b] of keys)this.keys.set(k,entry(b))
  this.torso=torso.map(entry)
  // a body that rests with lowered arms against one that rests with level arms: the arms should still point alike
  const ours=this.puppet.info.limbs,theirs=r.info.limbs,dir=(x:Quaternion)=>new Vector3(0,1,0).applyQuaternion(x)
  for(const side of ['left','right'] as const){
   const upper=between(dir(ours[side].upperRest),dir(theirs[side].upperRest)),fore=between(dir(ours[side].foreRest),dir(theirs[side].foreRest))
   for(const [k,e] of this.keys)if(k.startsWith(side+'UpperArm'))e.undo.multiply(upper);else if(k.startsWith(side+'LowerArm')||k.startsWith(side+'Hand')||k.startsWith(side+':'))e.undo.multiply(fore)
  }
 }
 private turn(e:{bone:Bone;undo:Quaternion}|undefined,out:Quaternion){
  if(!e)return false
  e.bone.matrixWorld.decompose(p,out,s)
  out.multiply(e.undo)
  return true
 }
 pose(r:AvatarReading,w:Wearer){
  this.read(r)
  const u=this.puppet,size=u.look.size,n=this.torso.length
  // the pelvis, in the new body's own space: as far from the feet as the wearer's, for its longer or shorter legs
  const legs=u.info.hipHeight/Math.max(0.05,r.hipRest)
  r.pos('hips',hips).sub(w.feet).applyQuaternion(q.setFromAxisAngle(Y,restYaw(u.rig)-r.heading)).multiplyScalar(legs)
  hips.y+=u.info.soleY
  u.solve(r.heading,(k,out)=>this.turn(this.keys.get(k),out),(i,m,out)=>n>0&&this.turn(this.torso[m>1?Math.round(i*(n-1)/(m-1)):n-1],out),hips)
  // a little under the floor is a small avatar's bent knees, not a place: on longer legs it would grow into a real sinking
  const low=Math.min(r.pos('leftFoot',v).y,r.pos('rightFoot',p).y)-w.feet.y-r.ankleRest,lift=low<0?Math.min(0,low+0.15*r.legLength):low
  u.stand(this.shared,w.feet,r.heading,size,lift*legs*size)
  // the platform's camera mode keeps saying first person while the photo camera is away from the head
  let own=w.isLocal&&w.firstPerson
  r.pos('head',head)
  if(own&&r.camera&&v.setFromMatrixPosition(r.camera.matrixWorld).distanceTo(head)>0.4*Math.max(0.5,r.k))own=false
  this.own=own
  if(own){
   const k=size*Math.max(0.2,Math.min(5,r.eye/Math.max(0.1,u.look.eye)))
   u.stand(this.ownM,w.feet,r.heading,k,lift*legs*k)
   v.copy(u.headAt).applyMatrix4(this.ownM)
   const e=this.ownM.elements
   e[12]+=head.x-v.x;e[14]+=head.z-v.z
   this.measured.scale=k
  }else this.measured.scale=size
  this.measured.heading=r.heading;this.measured.own=own
  u.place(own?this.ownM:this.shared,own)
  u.enter(this.scene)
 }
 /** a mirror shows the wearer what everyone else sees */
 nested(inside:boolean,w:Wearer|null){if(this.own&&w&&this.puppet.root.parent)this.puppet.place(inside?this.shared:this.ownM,!inside)}
 done(){this.puppet.leave()}
 hide(){this.puppet.leave()}
}

export class Worn{
 private body:PuppetBody
 private reader:AvatarReader
 constructor(scene:Scene,look:Look,mine:boolean){
  const puppet=look.puppet()
  if(mine)puppet.ownLines()
  this.body=new PuppetBody(scene,puppet)
  this.reader=new AvatarReader(scene,this.body,'avatar-pedestal')
 }
 get status(){return this.reader.status}
 get measured(){return this.body.measured}
 get puppet(){return this.body.puppet}
 get reading(){return this.reader}
 set(w:Wearer|null){this.reader.set(w)}
 dispose(){this.reader.dispose();this.body.puppet.dispose()}
}
