import {Matrix4,Quaternion,Vector3,type ArrayCamera,type Camera,type Object3D,type Scene} from 'three'
import {AvatarReader,type AvatarReading,type WearStatus,type Wearer,type WornBody} from './henshin/reader'
import type {Action,KaijuActor} from './kaiju/actor'

export type {Wearer,WearStatus}

/**
 * 巨獣を着る：変身の「体」の側（アバターの側は henshin/reader.ts）。ゴリラロボ（items/gorilla-robo/src/wear.ts）の型。
 *
 * 巨獣は着た人の骨をそのまま写さない（尾のある二足の巨体に人の腕振りは合わない）。自分の動きで歩き、着た人が
 * 動かす：どれだけ速く動くか（歩く速さ）、どこを見ているか（頭）、何をしたか（溜め・吐く・ほえる、Item.tsx から）。
 *
 * 大きさ：だれの画面でも 12 m（KAIJU_SCALE 倍）。
 * 本人の目線：本体のカメラはアバターの目の高さ（巨獣の足もと）にあるので、描くときだけカメラを巨獣の目まで持ち上げる
 * （scene.onBeforeRender でカメラの matrixWorld を動かし、描き終えたら戻す。本体のカメラの位置そのものは触らない）。
 * 一人称は真上へ持ち上げて頭とあごを描かず、三人称はアバターの頭からカメラまでを巨獣の大きさに合わせて伸ばす。
 * 鏡の中は頭つき。「本人の目から」＝一人称で、このレンダーのカメラがアバターの頭にあるとき。
 * 自撮り・写真のカメラ（頭から遠い）は持ち上げない。
 *
 * 狙い：着た人の目から、見ている向きへ（アバターの頭の骨から。本人の一人称ではカメラの向き）。その先で当たる所は
 * Item.tsx が求め、光線は口からそこへ走る。こうすると、本人が見た所と、12 m の口から撃つのをみんなが見る所が同じになる。
 */
export interface KaijuDrive{action:Action|null}

/** みんなに見える大きさ（模型 3 m の何倍か） */
export const KAIJU_SCALE=4
/** 模型での目の高さ（m、休みの姿） */
const KAIJU_EYE=2.7
/** 三人称のカメラがアバターの頭からこれより遠ければ（アバターの大きさの何倍か）、本体の三人称のカメラではないとみなす */
const VIEW_FAR=8
const Y=new Vector3(0,1,0),Zv=new Vector3(0,0,1)
const qHead=new Quaternion(),qYaw=new Quaternion()
const va=new Vector3(),vb=new Vector3(),vc=new Vector3()
const rootM=new Matrix4(),sharedM=new Matrix4(),holderInv=new Matrix4()
const vEye=new Vector3(),vCam=new Vector3()
const wrap=(a:number)=>Math.atan2(Math.sin(a),Math.cos(a))
const clamp=(x:number,a:number,b:number)=>x<a?a:x>b?b:x

class KaijuBody implements WornBody{
 readonly measured={scale:1,heading:0,speed:0,motion:'',gazeYaw:0,gazePitch:0}
 drive:KaijuDrive={action:null}
 /** 狙い（Item.tsx が光線の先から決める、体に対しての角度） */
 aimYaw=0;aimPitch=0
 /** 着た人の目と見ている向き（ワールド） */
 readonly gazeFrom=new Vector3();readonly gazeDir=new Vector3(0,0,1)
 /** 口（ワールド）：みんなに見える所と、本人の一人称で見える所 */
 readonly mouthShared=new Vector3();readonly mouthOwn=new Vector3()
 /** 足もと（ワールド） */
 readonly feet=new Vector3()
 /** いちど以上 pose() が来た */
 ready=false
 /** 最後のレンダーが本人の目からだった */
 own=false
 private yaw=0;private lastT=NaN;private last=new Vector3();private speed=0
 private readonly shared=new Matrix4()
 private readonly ownM=new Matrix4()
 /** 持ち上げたカメラと、元の matrixWorld（XR は目ごとのカメラも） */
 private lifted:{cam:Camera;was:Matrix4}[]=[]
 constructor(private actor:KaijuActor,private holder:Object3D){}
 hide(){this.after();this.actor.object.visible=false;this.own=false;this.ready=false}
 /** このレンダーのあいだだけ、カメラを delta だけ動かす */
 private lift(cam:Camera,delta:Vector3){
  const move=(c:Camera)=>{
   this.lifted.push({cam:c,was:c.matrixWorld.clone()})
   const e=c.matrixWorld.elements
   e[12]+=delta.x;e[13]+=delta.y;e[14]+=delta.z
   c.matrixWorldInverse.copy(c.matrixWorld).invert()
  }
  move(cam)
  if((cam as ArrayCamera).isArrayCamera)for(const c of (cam as ArrayCamera).cameras)move(c)
 }
 after(){
  for(const {cam,was} of this.lifted){cam.matrixWorld.copy(was);cam.matrixWorldInverse.copy(was).invert()}
  this.lifted.length=0
 }
 nested(inside:boolean){
  if(!this.own)return
  const obj=this.actor.object
  obj.matrix.copy(inside?this.shared:this.ownM)
  obj.updateMatrixWorld(true)
  this.actor.setHeadHidden(!inside)
 }
 pose(r:AvatarReading,w:Wearer){
  const a=this.actor
  this.holder.getWorldScale(vc)
  const s0=vc.x*KAIJU_SCALE
  // このレンダーのカメラ（XR のカメラは親がないが matrixWorld にプレイヤーの台が入っている：getWorldPosition() で作り直さない）
  let own=false,view=false
  if(w.isLocal&&r.camera){
   vCam.setFromMatrixPosition(r.camera.matrixWorld)
   r.pos('head',vb)
   const d=vCam.distanceTo(vb),k=Math.max(0.5,r.k)
   own=w.firstPerson&&d<=0.4*k
   view=own||(!!w.thirdPerson&&d<=VIEW_FAR*k)
  }
  this.own=own
  const s=s0
  this.measured.scale=s
  // 速さと向き（同じ時刻の 2 回目のレンダー＝鏡では進めない）
  const first=!Number.isFinite(this.lastT)
  const dt=first?0:clamp(w.t-this.lastT,0,0.2)
  if(first){this.speed=0;this.yaw=r.heading;this.last.copy(w.feet);this.lastT=w.t}
  else if(dt>0){
   const dx=w.feet.x-this.last.x,dz=w.feet.z-this.last.z,v=Math.hypot(dx,dz)/dt
   this.speed+=(v-this.speed)*Math.min(1,dt*6)
   // 歩いている間は進む向きへ（二本足は前にしか歩かない）、止まれば着た人の向きへ。巨体なのでゆっくり回る
   const firing=this.drive.action?.kind==='fire'
   const want=this.speed>0.4&&v>0.05&&!firing?Math.atan2(dx,dz):r.heading
   this.yaw+=wrap(want-this.yaw)*Math.min(1,dt*(firing?2.5:4))
   this.last.copy(w.feet);this.lastT=w.t
  }
  this.feet.copy(w.feet)
  this.measured.heading=this.yaw;this.measured.speed=this.speed
  qYaw.setFromAxisAngle(Y,this.yaw)
  rootM.compose(w.feet,qYaw,vc.set(s,s,s))
  sharedM.compose(w.feet,qYaw,vc.set(s0,s0,s0))
  // 見ている向き（体に対して）と、狙いのもと（目と向き、ワールド）
  r.axes('head',qHead)
  va.copy(Zv).applyQuaternion(qHead)
  const gy=clamp(wrap(Math.atan2(va.x,va.z)-this.yaw),-1.2,1.2),gp=clamp(-Math.asin(clamp(va.y,-1,1)),-0.6,0.5)
  this.measured.gazeYaw=gy;this.measured.gazePitch=gp
  // 本人の目線：巨獣の目の高さ。一人称はカメラの真上、三人称は巨獣の目からカメラまでを巨獣の大きさに伸ばす
  if(view){
   if(own)vEye.set(vCam.x,w.feet.y+KAIJU_EYE*s0,vCam.z)
   else{
    vb.set(w.feet.x,w.feet.y+r.eye,w.feet.z)
    vEye.copy(vCam).sub(vb).multiplyScalar(KAIJU_EYE*s0/Math.max(0.3,r.eye))
    vEye.x+=w.feet.x;vEye.y+=w.feet.y+KAIJU_EYE*s0;vEye.z+=w.feet.z
    vEye.y=Math.max(vEye.y,w.feet.y+0.6)
   }
  }
  if(own&&r.camera){
   const e=r.camera.matrixWorld.elements
   this.gazeFrom.copy(vEye)
   this.gazeDir.set(-e[8],-e[9],-e[10]).normalize()
  }else{
   r.pos('head',this.gazeFrom).addScaledVector(Y,0.08*r.k)
   this.gazeDir.copy(va).normalize()
  }
  // 速さは、みんなに見える大きさで割る（本人の画面でも足の運びはみんなと同じにする）
  a.drive({t:w.t,speed:this.speed/s0,gazeYaw:gy,gazePitch:gp,aimYaw:this.aimYaw,aimPitch:this.aimPitch,action:this.drive.action})
  this.measured.motion=a.shown
  a.setHeadHidden(own)
  if(own){
   // 隠した頭がカメラの真下に来るよう、体を後ろへずらす（見下ろすと肩と腕が見える）
   a.headPoint(va)
   vb.set(va.x*s,0,va.z*s).applyQuaternion(qYaw)
   vc.copy(vCam).sub(vb)
   rootM.setPosition(vc.x,w.feet.y,vc.z)
  }
  // 口（ワールド）
  a.mouth(va)
  this.mouthShared.copy(va).applyMatrix4(sharedM)
  this.mouthOwn.copy(va).applyMatrix4(rootM)
  const obj=a.object
  this.holder.updateWorldMatrix(true,false)
  holderInv.copy(this.holder.matrixWorld).invert()
  obj.matrixAutoUpdate=false
  this.shared.multiplyMatrices(holderInv,sharedM)
  this.ownM.multiplyMatrices(holderInv,rootM)
  obj.matrix.copy(own?this.ownM:this.shared)
  obj.visible=true
  obj.updateMatrixWorld(true)
  if(view&&r.camera)this.lift(r.camera,vb.copy(vEye).sub(vCam))
  this.ready=true
 }
 /** 足もとに対する体の向き（ワールドの yaw） */
 get bodyYaw(){return this.yaw}
}

/** 着た巨獣：Item.tsx が持つもの */
export class WearBridge{
 readonly body:KaijuBody
 private reader:AvatarReader
 constructor(scene:Scene,private actor:KaijuActor,holder:Object3D){
  this.body=new KaijuBody(actor,holder)
  this.reader=new AvatarReader(scene,this.body,'kaiju')
 }
 get status(){return this.reader.status}
 get measured(){return this.body.measured}
 /** 毎フレーム：だれが着ているか、何をしているか */
 set(w:Wearer|null,drive?:KaijuDrive){if(drive)this.body.drive=drive;this.reader.set(w)}
 debug(){return {...this.reader.debug(),...this.body.measured}}
 dispose(){this.reader.dispose();this.actor.setHeadHidden(false)}
}
