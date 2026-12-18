import {Matrix4,Quaternion,Vector3,type Object3D,type Scene} from 'three'
import {managerFor,type RenderHook,type Wearer} from './henshin/reader'
import {atEase,bodySign,drawn,Look,pointsOf,sameBody,type BodySign,type Puppet} from './look'
import {selectActorRig} from './pose-lib/adapters/xrift.mjs'
import {canon} from './canon'
import {Worn} from './wear'

/**
 * What one pedestal draws on this screen: the look on the stand, and the people who have taken it.
 *
 * Every screen takes the look by itself, from the owner's avatar in its own scene. The bodies are put in the scene
 * only for the length of each render: the other 変身 items, and this one, look for "the skeleton that belongs to
 * nobody else" to find the local avatar, and a second skeleton standing about would confuse them.
 */
export interface Owner{userId:string;isLocal:boolean;feet:Vector3;eyeHeight:number|null}
export type TakeResult={ok:true;look:Look}|{ok:false;why:string}

/** The look of somebody who is in this scene now. sign: only if it is still this body. */
export function takeLook(scene:Scene,o:Owner,sign:BodySign|null):TakeResult{
 const found=selectActorRig({scene,userId:o.userId,isLocal:o.isLocal,feet:o.feet})
 if(found.status!=='ready'||!found.rig)return {ok:false,why:found.status+(found.diagnosis?.reason?': '+found.diagnosis.reason:'')}
 try{
  if(sign&&!sameBody(sign,bodySign(canon(found.rig).info,pointsOf(drawn(scene,[found.rig.skeleton,...found.relatedSkeletons])))))return {ok:false,why:'another avatar now'}
  const look=Look.take(scene,found.rig,found.relatedSkeletons,o.eyeHeight)
  // a look that cannot be built must not be shown as if it could
  look.puppet().dispose()
  return {ok:true,look}
 }catch(error){return {ok:false,why:String(error)}}
}

const RETRY_S=0.7
const pos=new Vector3(),rot=new Quaternion(),scl=new Vector3(),fwd=new Vector3(),at=new Matrix4()

export class Stage{
 look:Look|null=null
 /** why there is no look yet (console and the dev page) */
 why=''
 shown:Puppet|null=null
 readonly worn=new Map<string,Worn>()
 private triedAt=-Infinity
 private t=0
 private hook:RenderHook
 private mgr:ReturnType<typeof managerFor>
 private broken=false
 /** top: an object on the top of the stand, facing the front */
 constructor(private scene:Scene,private top:()=>Object3D|null){
  this.mgr=managerFor(scene)
  this.hook={before:depth=>{if(depth===1)this.draw()},after:depth=>{if(depth===1)this.shown?.leave()}}
  this.mgr.hooks.add(this.hook)
 }
 setLook(look:Look|null){
  if(look===this.look)return
  this.clear()
  this.look=look
  if(look)this.shown=look.puppet()
 }
 /** every frame while somebody's look is up and this screen does not have it yet */
 seek(owner:Owner,sign:BodySign|null):Look|null{
  const now=performance.now()/1000
  if(this.look||now-this.triedAt<RETRY_S)return null
  this.triedAt=now
  const r=takeLook(this.scene,owner,sign)
  if(r.ok){this.setLook(r.look);this.why='';console.info('[avatar-pedestal] the look is up');return r.look}
  if(r.why!==this.why){this.why=r.why;console.info('[avatar-pedestal] no look yet:',r.why)}
  return null
 }
 update(t:number,wearers:Wearer[]){
  this.t=t
  this.look?.settle()
  const on=new Set<string>()
  if(this.look)for(const w of wearers){
   on.add(w.userId)
   let x=this.worn.get(w.userId)
   if(!x)this.worn.set(w.userId,x=new Worn(this.scene,this.look,w.isLocal))
   x.set(w)
  }
  for(const [id,x] of this.worn)if(!on.has(id)){x.dispose();this.worn.delete(id)}
 }
 private draw(){
  const u=this.shown,o=this.top()
  if(!u||!o||this.broken)return
  // hidden with the item (a parent that is off)
  for(let n:Object3D|null=o;n;n=n.parent)if(!n.visible)return
  try{
   o.matrixWorld.decompose(pos,rot,scl)
   fwd.set(0,0,1).applyQuaternion(rot)
   const heading=Math.atan2(fwd.x,fwd.z)
   atEase(u,heading,this.t)
   u.place(u.stand(at,pos,heading,u.look.size*scl.y,0))
   u.enter(this.scene)
  }catch(error){this.broken=true;u.leave();console.warn('[avatar-pedestal] the look could not be drawn',error)}
 }
 private clear(){
  for(const x of this.worn.values())x.dispose()
  this.worn.clear()
  this.shown?.dispose();this.shown=null
  // (the look itself is kept by keep.ts: it outlives this stage)
  this.look=null
  this.broken=false;this.triedAt=-Infinity;this.why=''
 }
 dispose(){this.clear();this.mgr.hooks.delete(this.hook);if(!this.mgr.hooks.size)this.mgr.dispose()}
}
