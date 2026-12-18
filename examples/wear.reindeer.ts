import {Quaternion,Vector3,Matrix4,type Object3D,type Scene} from 'three'
import {AvatarReader,type AvatarReading,type WearStatus,type Wearer,type WornBody} from './henshin/reader'
import type {DeerActor} from './deer/actor'
import type {MotionName} from './deer/motions'

export type {Wearer,WearStatus}

/**
 * Becoming the reindeer: the body half of 変身 (the avatar half is henshin/reader.ts, shared with 村人A and the
 * gorilla-robot).
 *
 * A reindeer is not given the wearer's bones (a person's walk on four legs looks wrong). It keeps its own motions
 * and the wearer drives them: how fast they go picks the gait (walk, trot, gallop) and the body turns to where they
 * go; where they look turns its neck and head; in the air (a jump, or the platform's fly mode) it runs on the sky,
 * leaving glints where its hooves push off. Lying down and pawing for food are keys (Item.tsx).
 *
 * Size: everyone sees it at its own size. In the wearer's own first-person view it is scaled so that its eyes are at
 * the avatar's eye height and moved back so that its (hidden) head is under the camera: looking down shows the neck,
 * the mane and the forelegs.
 */
export interface DeerDrive{shot:{name:MotionName;t0:number}|null;lie:{down:boolean;at:number}
 /** what the platform says of the wearer: on the ground or not, and their vertical speed (m/s) */
 grounded:boolean;vy:number}

const Y=new Vector3(0,1,0),Zv=new Vector3(0,0,1)
const qHead=new Quaternion(),qYaw=new Quaternion()
const va=new Vector3(),vb=new Vector3(),vc=new Vector3()
const rootM=new Matrix4(),sharedM=new Matrix4(),holderInv=new Matrix4()
const wrap=(a:number)=>Math.atan2(Math.sin(a),Math.cos(a))
/** first person: how far below the camera its eyes go (m, its own size): the top of its skull and the crest of the neck are about this much above the eyes */
const FP_DROP=0.14

class DeerBody implements WornBody{
 readonly measured={scale:1,heading:0,speed:0,turn:0,motion:'' as string,gazeYaw:0,gazePitch:0,air:false,vy:0}
 drive:DeerDrive={shot:null,lie:{down:false,at:-99},grounded:true,vy:0}
 private yaw=0;private lastT=NaN;private last=new Vector3();private speed=0;private turn=0
 private ground=0;private vy=0;private airFor=0;private groundFor=0;private air=false
 constructor(private actor:DeerActor,private holder:Object3D){}
 hide(){this.actor.object.visible=false;this.own=false}
 /** nobody is in it any more: it is not anybody's own view */
 off(){this.own=false}
 /**
  * A render inside the main one (a mirror) shows the reindeer as everyone else sees it: its own size, standing where
  * the wearer stands, its head on. Back out of it, the wearer's own view again.
  */
 nested(inside:boolean,w:Wearer|null){
  if(!this.own||!w)return
  const obj=this.actor.object
  obj.matrix.copy(inside?this.shared:this.ownM)
  obj.updateMatrixWorld(true)
  this.actor.setHeadHidden(!inside)
 }
 /** the last render was through the wearer's own eyes (first person, the camera at the avatar's head) */
 private own=false
 /** where the body is for everyone, and where it is for the wearer's own eyes (item space) */
 private readonly shared=new Matrix4()
 private readonly ownM=new Matrix4()
 pose(r:AvatarReading,w:Wearer){
  const a=this.actor
  this.holder.getWorldScale(vc)
  const restEye=a.rig.data.eye[1]+FP_DROP
  // through the wearer's own eyes: first person, and this render's camera at their head. The platform's camera mode
  // keeps saying first person while the photo camera is away from the head (a selfie): that one sees it as everyone does
  let own=w.isLocal&&w.firstPerson
  if(own&&r.camera){
   // (read its matrix as drawn: in VR the camera has no parent and its matrixWorld carries where the player stands,
   // which getWorldPosition would throw away by recomputing it from the camera alone)
   va.setFromMatrixPosition(r.camera.matrixWorld)
   r.pos('head',vb)
   if(va.distanceTo(vb)>0.4*Math.max(0.5,r.k))own=false
  }
  this.own=own
  const s0=vc.x
  const s=own?Math.max(0.3,Math.min(3,r.eye/restEye)):s0
  this.measured.scale=s
  // how fast the wearer goes over the ground, and which way (a frame may be drawn twice: only a new moment counts)
  const first=!Number.isFinite(this.lastT)
  const dt=first?0:Math.max(0,Math.min(0.2,w.t-this.lastT))
  if(first){this.speed=0;this.yaw=r.heading;this.last.copy(w.feet);this.lastT=w.t;this.ground=w.feet.y}
  else if(dt>0){
   const dx=w.feet.x-this.last.x,dz=w.feet.z-this.last.z,v=Math.hypot(dx,dz)/dt
   this.speed+=(v-this.speed)*Math.min(1,dt*7)
   // on the move it turns to where it goes (its legs only go forwards); standing, to where the wearer faces
   const want=this.speed>0.35&&v>0.05?Math.atan2(dx,dz):r.heading
   const before=this.yaw
   this.yaw+=wrap(want-this.yaw)*Math.min(1,dt*(this.speed>0.35?5:3))
   this.turn+=(wrap(this.yaw-before)/dt-this.turn)*Math.min(1,dt*6)
   // in the air: the platform says so (a jump, a fall, its fly mode); the feet moving up or down fast say so too
   // (for somebody else, in case their 'on the ground' is not passed on). Short blips do not count either way
   const vy=(w.feet.y-this.last.y)/dt
   this.vy+=(vy-this.vy)*Math.min(1,dt*6)
   const up=!this.drive.grounded||Math.abs(this.vy)>1.2
   if(up){this.airFor+=dt;this.groundFor=0}else{this.groundFor+=dt;this.airFor=0}
   if(!this.air&&this.airFor>0.06)this.air=true
   if(this.air&&this.groundFor>0.1)this.air=false
   this.last.copy(w.feet);this.lastT=w.t
  }
  this.measured.heading=this.yaw;this.measured.speed=this.speed;this.measured.turn=this.turn;this.measured.air=this.air;this.measured.vy=this.vy
  qYaw.setFromAxisAngle(Y,this.yaw)
  rootM.compose(w.feet,qYaw,vc.set(s,s,s))
  sharedM.compose(w.feet,qYaw,vc.set(s0,s0,s0))
  // where the wearer looks, against the body
  r.axes('head',qHead)
  va.copy(Zv).applyQuaternion(qHead)
  const gy=Math.max(-1.4,Math.min(1.4,wrap(Math.atan2(va.x,va.z)-this.yaw))),gp=Math.max(-0.7,Math.min(0.8,-Math.asin(Math.max(-1,Math.min(1,va.y)))))
  this.measured.gazeYaw=gy;this.measured.gazePitch=gp
  const d=this.drive
  const vy=Math.abs(this.drive.vy)>0.05?this.drive.vy:this.vy
  const shown=a.drive({t:w.t,speed:this.speed/s,turn:this.turn,gazeYaw:gy,gazePitch:gp,shot:d.shot,lie:d.lie,air:this.air,vy:vy/s})
  this.measured.motion=shown
  a.setHeadHidden(own)
  if(own){
   // the camera is at the avatar's eyes: put the reindeer's eyes there, and then a little lower, so that the camera is
   // just above the top of its head and neck instead of inside them (looking down shows the neck, the mane, the forelegs)
   a.headPoint(va)
   vb.set(va.x*s,0,va.z*s).applyQuaternion(qYaw)
   vc.copy(w.feet).sub(vb)
   rootM.setPosition(vc.x,w.feet.y-FP_DROP*s,vc.z)
  }
  // in the air the platform has the avatar up there: the reindeer is drawn where the avatar is
  const obj=a.object
  this.holder.updateWorldMatrix(true,false)
  holderInv.copy(this.holder.matrixWorld).invert()
  obj.matrixAutoUpdate=false
  this.shared.multiplyMatrices(holderInv,sharedM)
  this.ownM.multiplyMatrices(holderInv,rootM)
  obj.matrix.copy(own?this.ownM:this.shared)
  obj.visible=true
  obj.updateMatrixWorld(true)
  a.afterPlace(this.shared)
 }
}

/** The reindeer, worn: what Item.tsx holds. */
export class WearBridge{
 private body:DeerBody
 private reader:AvatarReader
 constructor(scene:Scene,private actor:DeerActor,holder:Object3D){
  this.body=new DeerBody(actor,holder)
  this.reader=new AvatarReader(scene,this.body,'reindeer')
 }
 get status(){return this.reader.status}
 get measured(){return this.body.measured}
 get showAvatar(){return this.reader.showAvatar}
 set showAvatar(v:boolean){this.reader.showAvatar=v}
 set(w:Wearer|null,drive?:DeerDrive){if(drive)this.body.drive=drive;if(!w)this.body.off();this.reader.set(w)}
 debug(){return {...this.reader.debug(),...this.body.measured}}
 dispose(){this.reader.dispose();this.actor.setHeadHidden(false)}
}
