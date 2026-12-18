import {Quaternion,Vector3,type Object3D,type Scene} from 'three'
import {AvatarReader,type AvatarReading,type WearStatus,type Wearer,type WornBody} from './henshin/reader'
import type {BirdActor,WornArms,WornInput} from './bird/actor'

export type {Wearer,WearStatus}

/**
 * 変身: being the 文鳥 (the body half; the avatar half is henshin/reader.ts, the same as 村人A and the gorilla).
 *
 * A bird is not given the wearer's bones: a bird walking on two legs with its back upright is a person in a bird
 * suit. It keeps its own motions and the wearer drives them (BirdActor.drive): how fast the feet go over the ground
 * (it hops after them, or skims low going fast), whether the platform has them in the air (F flying, Space jumping:
 * it beats its wings), whether the avatar crouches or sits (it settles on its belly), which way they face and look
 * (it turns by hops, its head follows their gaze). Standing still it does what a bird does by itself. In VR the
 * wings follow the wearer's arms (out to the side opens them, up and down beats them).
 *
 * Everyone sees the bird at its own size (GIANT_HEIGHT). Through the wearer's own eyes its head is left out, and the
 * body is moved back so that the head would be where the camera is: looking down shows its back and wings.
 */
/** the crown of the model at rest (standing, the body sits lower on its legs: it stands about 1.2 m tall) */
export const GIANT_HEIGHT=1.45

/** what Item.tsx knows of the wearer that the avatar does not tell: from the platform's PlayerMovement */
export interface WearMove{grounded:boolean;vyM:number;vr:boolean
 /** how far the ground is below their feet (m, from a ray into the world's colliders); null: nothing within reach */
 gap?:number|null
 /** VR: where the tracked hands are, against the avatar (PlayerMovement.vrTracking: turned with it, from its feet) */
 hands?:{l:{x:number;y:number;z:number};r:{x:number;y:number;z:number}}|null}

const clamp=(v:number,a:number,b:number)=>Math.max(a,Math.min(b,v))
const Y=new Vector3(0,1,0)
const qa=new Quaternion(),qb=new Quaternion(),va=new Vector3(),vb=new Vector3(),vc=new Vector3(),vd=new Vector3()
const feetL=new Vector3(),velL=new Vector3(),gaze=new Vector3(),fwd=new Vector3(),left=new Vector3(),up=new Vector3()
/** farther than this above the ground the person is in the air, whatever the platform says (its fly mode says "grounded") */
export const AIR_GAP=0.3
const wrap=(a:number)=>Math.atan2(Math.sin(a),Math.cos(a))
/** how much a joint is bent: the angle between the bone into it (a to b) and the bone out of it (b to c) */
const bend=(a:Vector3,b:Vector3,c:Vector3)=>{
 const ux=b.x-a.x,uy=b.y-a.y,uz=b.z-a.z,wx=c.x-b.x,wy=c.y-b.y,wz=c.z-b.z
 const d=Math.hypot(ux,uy,uz)*Math.hypot(wx,wy,wz)
 return d>1e-9?Math.acos(clamp((ux*wx+uy*wy+uz*wz)/d,-1,1)):0
}

class BirdBody implements WornBody{
 readonly measured={speedM:0,crouch:0,sit:0,grounded:true,heading:0,feet:[0,0,0] as number[],gap:null as number|null,probe:false,riding:false,hipsLeg:1,headUp:1,knees:0,low:'' as string}
 move:WearMove={grounded:true,vyM:0,vr:false}
 private lastT=NaN;private last=new Vector3();private speed=0;private vel=new Vector3()
 private crouch=0;private sit=0
 /** the ray under the feet has found the ground at least once while the platform said "grounded": the world's
  * colliders can be seen from here, so nothing under the feet means the air (and not that nothing can be seen) */
 private probeOk=false
 private input:WornInput={t:0,feet:new Vector3(),vel:new Vector3(),speedM:0,vyM:0,grounded:true,facing:0,crouch:0,sit:0,gaze:null,arms:null}
 private arms:WornArms={outL:0,outR:0,elevL:0,elevR:0}
 constructor(private actor:BirdActor,private giant:Object3D,private neckFwd:number){}
 hide(){this.actor.object.visible=false}
 nested(inside:boolean,w:Wearer|null){this.actor.setHeadHidden(!inside&&!!w?.isLocal&&w.firstPerson)}
 pose(r:AvatarReading,w:Wearer){
  const g=this.giant
  g.updateWorldMatrix(true,false)
  // the way the item faces in the world: yaws are given against it
  g.getWorldQuaternion(qa);va.set(0,0,1).applyQuaternion(qa)
  const gyaw=Math.atan2(va.x,va.z)
  // (a frame may be drawn more than once: only a new moment moves things on)
  const first=!Number.isFinite(this.lastT)
  const dt=first?0:Math.max(0,Math.min(0.2,w.t-this.lastT))
  if(first){this.speed=0;this.vel.set(0,0,0);this.last.copy(w.feet);this.lastT=w.t}
  else if(dt>0){
   vb.subVectors(w.feet,this.last).multiplyScalar(1/dt);vb.y=0
   this.vel.lerp(vb,Math.min(1,dt*10))
   this.speed=Math.hypot(this.vel.x,this.vel.z)
   this.last.copy(w.feet);this.lastT=w.t
  }
  // sitting: the thighs forward and the feet out in front (on a chair, or riding a vehicle)
  r.pos('hips',va)
  const hipsUp=(va.y-w.feet.y)/Math.max(0.1,r.hipRest)
  r.pos('leftUpperLeg',vb);r.pos('leftLowerLeg',vc);r.pos('leftFoot',vd)
  const thigh=Math.atan2(Math.hypot(vc.x-vb.x,vc.z-vb.z),vb.y-vc.y)
  fwd.set(Math.sin(r.heading),0,Math.cos(r.heading))
  const ahead=(vd.x-vb.x)*fwd.x+(vd.z-vb.z)*fwd.z
  const seated=thigh>1.05&&ahead>0.25*r.legLength&&(this.move.grounded||Math.abs(this.move.vyM)<0.05)
  // in the air: what the platform says, or nothing under the feet. (Its fly mode, F, says "grounded" all along:
  // going by that alone the bird walked about up in the air.) Every screen casts the same ray at the same place.
  // Not while seated: on a seat the platform hangs the feet about 0.4 m under it, often with nothing of the
  // vehicle beneath (v8 flapped all the way on vehicles), and a flying vehicle carries them high up.
  const gap=this.move.gap??null
  if(this.move.grounded&&gap!==null&&gap<AIR_GAP)this.probeOk=true
  const riding=seated||this.sit>0.5
  const grounded=riding||(this.move.grounded&&!(this.probeOk&&(gap===null||gap>AIR_GAP)))
  // crouching (C): measured on the avatar itself, against its own feet, not against where the platform says the
  // feet are (that may go down with the crouch): the hips come down towards the ankles with both knees bent, or the
  // head comes down a long way. (Running bends one knee at a time, and fast: not counted.)
  const bendL=bend(vb,vc,vd),footL=vd.y
  r.pos('rightUpperLeg',vb);r.pos('rightLowerLeg',vc);r.pos('rightFoot',vd)
  const bendR=bend(vb,vc,vd),footY=Math.min(footL,vd.y)
  const hipsLeg=(va.y-footY)/Math.max(0.1,r.hipRest-r.ankleRest)
  r.pos('head',vc)
  const headUp=(vc.y-footY)/Math.max(0.3,r.eye-r.ankleRest)
  const knees=Math.min(bendL,bendR)
  const why=seated||this.speed>3?'':hipsLeg<0.92&&knees>0.45?'knees':hipsLeg<0.8?'hips':headUp<0.82?'head':hipsUp<0.8?'feet':''
  const low=why!==''
  const k=dt>0?Math.min(1,dt*8):first?1:0
  this.sit+=((seated?1:0)-this.sit)*k;this.crouch+=((low?1:0)-this.crouch)*k
  // where it stands: under the feet; on a seat, on the seat (just under the hips)
  feetL.copy(w.feet)
  // (if the platform's feet have gone down into the floor, crouching, it stays on the floor)
  if(grounded&&gap!==null&&gap<0&&this.sit<=0.5)feetL.y-=gap
  if(this.sit>0.5){feetL.x=va.x;feetL.z=va.z;feetL.y=va.y-0.09*r.k}
  // through the wearer's own eyes: move it back so that its (hidden) head is under the camera
  if(w.isLocal&&w.firstPerson)feetL.addScaledVector(fwd,-this.neckFwd)
  const s=g.getWorldScale(vb).x
  g.worldToLocal(feetL)
  velL.copy(this.vel).applyQuaternion(qb.copy(qa).invert()).multiplyScalar(1/s)
  // where the wearer looks
  r.pos('head',vc);r.axes('head',qb)
  va.set(0,0,1).applyQuaternion(qb)
  gaze.copy(vc).addScaledVector(va,2.5)
  g.worldToLocal(gaze)
  // VR: the arms open and beat the wings. Read from the tracked hands themselves (the avatar's arms follow them
  // only as far as its own arm solver goes): out to the side opens a wing, its height against the shoulder beats it.
  let arms:WornArms|null=null
  const hands=this.move.vr?this.move.hands:null
  if(hands){
   const shoulder=r.eye-0.2
   for(const [side,h] of [['left',hands.l],['right',hands.r]] as const){
    const lat=Math.abs(h.x)
    const out=clamp((lat-0.22)/0.35,0,1),elev=Math.atan2(h.y-shoulder,Math.max(0.05,lat))
    if(side==='left'){this.arms.outL=out;this.arms.elevL=elev}else{this.arms.outR=out;this.arms.elevR=elev}
   }
   arms=this.arms
  }
  const i=this.input
  i.t=w.t;i.feet.copy(feetL);i.vel.copy(velL);i.speedM=this.speed;i.vyM=this.move.vyM;i.grounded=grounded
  i.facing=wrap(r.heading-gyaw);i.crouch=this.crouch;i.sit=this.sit;i.gaze=gaze;i.arms=arms
  this.actor.setHeadHidden(w.isLocal&&w.firstPerson)
  this.actor.drive(i)
  const m=this.measured
  m.speedM=this.speed;m.crouch=this.crouch;m.sit=this.sit;m.grounded=grounded;m.heading=i.facing;m.feet=feetL.toArray()
  m.gap=gap;m.probe=this.probeOk;m.riding=riding;m.hipsLeg=hipsLeg;m.headUp=headUp;m.knees=knees;m.low=why
  this.actor.object.visible=true
  g.updateMatrixWorld(true)
  void Y
 }
}

/** The 文鳥, worn: what Item.tsx holds. giant: the group the bird is drawn in while worn (scaled up to GIANT_HEIGHT). */
export class BirdWear{
 private body:BirdBody
 private reader:AvatarReader
 constructor(scene:Scene,private actor:BirdActor,giant:Object3D,neckFwd:number){
  this.body=new BirdBody(actor,giant,neckFwd)
  this.reader=new AvatarReader(scene,this.body,'buncho')
 }
 get status(){return this.reader.status}
 get measured(){return this.body.measured}
 get showAvatar(){return this.reader.showAvatar}
 set showAvatar(v:boolean){this.reader.showAvatar=v}
 /** every frame: who is inside (null: nobody), and what the platform says of their movement */
 set(w:Wearer|null,move?:WearMove){if(move)this.body.move=move;this.reader.set(w)}
 debug(){return {...this.reader.debug(),...this.body.measured}}
 dispose(){this.reader.dispose();this.actor.setHeadHidden(false)}
}
