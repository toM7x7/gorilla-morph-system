import {Bone,Group,Matrix4,Mesh,Object3D,Quaternion,Skeleton,SkinnedMesh,Vector3,type BufferGeometry,type Material,type Scene} from 'three'
import {bindBetween,canon} from './canon'
import {authoringRig} from './pose-lib/authoring/rig.mjs'
import {prepareRig,type HumanoidRig,type PreparedRig} from './pose-lib/vendor/render-pose.mjs'
import {avatarMeshes,type Info} from './henshin/reader'

/**
 * 姿の写し。An avatar that is already in this scene, taken down as a look that can be drawn again elsewhere.
 *
 * Nothing is loaded, sent or stored: geometry and textures are the ones this screen already holds for the person
 * who wears them. The look lives only as long as this page does.
 *
 * The tree is rebuilt here from plain bones instead of SkeletonUtils.clone: the platform hangs its own objects in
 * an avatar (a look-at proxy whose constructor needs a VRM object, hit targets), which cannot be cloned, and only
 * the meshes drawn by the avatar's skeletons and the nodes that carry them are wanted.
 *
 * What it leans on in the platform (read from its public code 2026-12-17, not promised by the SDK):
 * - layers 0 default, 9 first person only, 10 third person only; the headless copy of a mesh is named "(erase)"
 * - on the local avatar the third-person materials are private copies whose colorWrite/depthWrite are switched per
 *   render, so a copy of them has to switch both back on
 * - changing avatars disposes the old geometry and materials: three uploads them again when something still draws them
 */
const FIRST_PERSON_ONLY=9,THIRD_PERSON_ONLY=10

interface Node{parent:number;bone:boolean;name:string;p:Vector3;q:Quaternion;s:Vector3}
interface Part{geometry:BufferGeometry;material:Material|Material[];skeleton:number;parent:number;local:Matrix4;bind:Matrix4;order:number;morph:number[]|undefined;from:Mesh|null;cast:boolean;receive:boolean}
/** three numbers of the skeleton file that do not depend on the pose or the clothes: is this still the same body? */
/** then, when known, how many points its skin has: bodies of one make share their bones, and differ in their clothes */
export type BodySign=number[]
export const sameBody=(a:BodySign,b:BodySign)=>[0,1,2].every(i=>Math.abs(a[i]-b[i])<=0.02*Math.max(Math.abs(a[i]),Math.abs(b[i]),1e-3))&&(a[3]===undefined||b[3]===undefined||a[3]===b[3])
export const bodySign=(info:Info,points:number):BodySign=>[...[info.hipHeight,info.legLength,info.armLength].map(v=>Math.round(v*1e4)/1e4),points]
/** the meshes an avatar is seen by (not the headless copies kept for its owner's own eyes) */
export function drawn(scene:Scene,skeletons:Skeleton[]):Mesh[]{
 return (avatarMeshes(scene,new Set(skeletons)) as Mesh[]).filter(o=>!o.name.includes('(erase)')&&(o.layers.mask&~(1<<FIRST_PERSON_ONLY))!==0&&o.visible)
}
export const pointsOf=(meshes:Mesh[])=>meshes.reduce((n,o)=>n+(o.geometry.getAttribute('position')?.count??0),0)

const v=new Vector3(),v2=new Vector3(),q=new Quaternion(),q2=new Quaternion(),one=new Vector3()
const Y=new Vector3(0,1,0)
/** the way a body faces in its own file (rad about +Y) */
export const restYaw=(rig:PreparedRig)=>{v.set(0,0,1).applyQuaternion(rig.restBasis);return Math.atan2(v.x,v.z)}

/** The bones that take part in a pose, by a name both bodies share. The spine is kept apart: its length varies. */
export function keyBones(rig:PreparedRig,info:Info){
 const keys=new Map<string,Bone>(),b=rig.bones
 const put=(k:string,x:Bone|null|undefined)=>{if(x&&rig.restRotations.has(x))keys.set(k,x)}
 for(const k of ['hips','neck','head'])put(k,b[k])
 for(const s of ['left','right'] as const){
  for(const k of ['UpperArm','LowerArm','Hand','UpperLeg','LowerLeg','Foot'])put(s+k,b[s+k])
  put(s+'Shoulder',info.shoulders[s]);put(s+'Toes',info.toes[s])
  for(const f of info.hands[s].fingers)f.bones.forEach((x,i)=>put(`${s}:${f.name}:${i}`,x))
 }
 return {keys,torso:info.torso}
}

/**
 * A tail or a skirt may have a skeleton that shares no bone with the body's. It is usually bound in the same space:
 * then its root is as far from the body's bone it hangs on as it is now. If not, it stays as it hangs now (null).
 */
function hangsWith(body:Skeleton,own:Skeleton,size:number):Matrix4|null{
 const at=new Map<Object3D,number>(body.bones.map((b,i)=>[b,i]))
 for(let i=0;i<own.bones.length;i++){
  for(let n=own.bones[i].parent;n;n=n.parent){
   const j=at.get(n)
   if(j===undefined)continue
   const bound=v.setFromMatrixPosition(body.boneInverses[j].clone().invert()).distanceTo(v2.setFromMatrixPosition(own.boneInverses[i].clone().invert()))
   const now=n.getWorldPosition(v).distanceTo(own.bones[i].getWorldPosition(v2))/size
   if(Math.abs(bound-now)<0.02+0.1*now)return new Matrix4()
   break
  }
 }
 return null
}

export class Look{
 readonly nodes:Node[]=[]
 readonly parts:Part[]=[]
 readonly skeletons:{bones:number[];inverses:Matrix4[]}[]=[]
 readonly roles:Record<string,number>={}
 private settleUntil=performance.now()+6000
 private source?:WeakRef<Mesh>
 private first:Puppet|null=null
 private spent=new Set<BufferGeometry>()
 private onSpent=(e:{target:unknown})=>{this.spent.add(e.target as BufferGeometry)}
 private constructor(readonly sign:BodySign,/** its size in the world against its own file */readonly size:number,/** eye height in the world (m) */readonly eye:number){}

 /** Take the look of the avatar this rig belongs to. Throws when there is nothing that can be drawn. */
 static take(scene:Scene,raw:HumanoidRig,related:Skeleton[],eyeHeight:number|null,expected:BodySign|null=null):Look{
  const {info,c:toModel}=canon(raw),b=raw.bones,rig=raw
  const legW=b.leftUpperLeg.getWorldPosition(v).distanceTo(b.leftLowerLeg.getWorldPosition(v2))+v2.distanceTo(b.leftFoot.getWorldPosition(one))
  const size=legW/Math.max(1e-6,info.legLength)
  const eye=eyeHeight??(info.hipHeight+info.restHeadLocal.y+0.09*info.legLength)*size
  const meshes=drawn(scene,[rig.skeleton,...related])
  if(!meshes.length)throw new Error('no meshes')
  const sign=bodySign(info,pointsOf(meshes))
  if(expected&&!sameBody(expected,sign))throw new Error('another avatar now')
  const look=new Look(sign,size,eye)
  look.source=new WeakRef(raw.mesh)
  look.ankle=info.ankleHeight;look.hip=info.hipHeight
  const chain=(o:Object3D)=>{const c:Object3D[]=[];for(let n:Object3D|null=o;n;n=n.parent)c.unshift(n);return c}
  // the lowest node that holds the hips and every mesh
  let common=chain(b.hips)
  for(const o of meshes){const c=chain(o);let i=0;while(i<common.length&&common[i]===c[i])i++;common=common.slice(0,i)}
  const root=common[common.length-1]
  if(!root)throw new Error('no common root')
  const index=new Map<Object3D,number>()
  const binds=new Map<Object3D,Matrix4>()
  const skeletons=[...new Set(meshes.flatMap(o=>(o as SkinnedMesh).isSkinnedMesh?[(o as SkinnedMesh).skeleton]:[]))]
  for(const s of [rig.skeleton,...skeletons]){
   // skins may be bound in spaces of their own
   const to=bindBetween(rig.skeleton,s)??hangsWith(rig.skeleton,s,size)
   if(to)s.bones.forEach((x,i)=>{if(!binds.has(x))binds.set(x,toModel.clone().multiply(to).multiply(s.boneInverses[i].clone().invert()))})
  }
  look.toModel=toModel.clone()
  // every node gets its place at rest: from the bind matrices where there is one, else as it hangs now
  const acc:Matrix4[]=[]
  const add=(o:Object3D):number=>{
   const known=index.get(o)
   if(known!==undefined)return known
   const isRoot=o===root||!o.parent,parent=isRoot?-1:add(o.parent!)
   const local=new Matrix4()
   const bind=binds.get(o)
   if(!isRoot||bind){if(isRoot)local.copy(bind!);else if(bind)local.copy(acc[parent]).invert().multiply(bind);else{o.updateMatrix();local.copy(o.matrix)}}
   const n:Node={parent,bone:!!(o as Bone).isBone,name:o.name,p:new Vector3(),q:new Quaternion(),s:new Vector3()}
   local.decompose(n.p,n.q,n.s)
   acc.push(parent<0?local.clone():acc[parent].clone().multiply(local))
   look.nodes.push(n)
   index.set(o,look.nodes.length-1)
   return look.nodes.length-1
  }
  add(root)
  // in the order of the avatar's own tree: the fingers and toes are read from the children's order
  root.traverse(o=>{if(binds.has(o))add(o)})
  for(const s of skeletons){for(const x of s.bones)add(x);look.skeletons.push({bones:s.bones.map(x=>index.get(x)!),inverses:s.boneInverses.map(x=>x.clone())})}
  if(!skeletons.includes(rig.skeleton))throw new Error('the body itself is not drawn')
  look.main=skeletons.indexOf(rig.skeleton)
  for(const [role,bone] of Object.entries(b))if(index.has(bone))look.roles[role]=index.get(bone)!
  const copies=new Map<Material,Material>()
  try{for(const o of meshes){
   const skinned=(o as SkinnedMesh).isSkinnedMesh?o as SkinnedMesh:null
   const masked=o.layers.isEnabled(THIRD_PERSON_ONLY)
   const copy=(x:Material)=>{
    let c=copies.get(x)
    if(!c){c=x.clone();if(masked&&!c.colorWrite){c.colorWrite=true;c.depthWrite=true}copies.set(x,c)}
    return c
   }
   o.updateMatrix()
   look.parts.push({geometry:o.geometry,material:Array.isArray(o.material)?o.material.map(copy):copy(o.material),
    skeleton:skinned?skeletons.indexOf(skinned.skeleton):-1,parent:skinned?0:o.parent?add(o.parent):0,local:skinned?new Matrix4():o.matrix.clone(),
    bind:skinned?skinned.bindMatrix.clone():new Matrix4(),order:o.renderOrder,morph:o.morphTargetInfluences?.slice(),from:o.morphTargetInfluences?o:null,cast:true,receive:o.receiveShadow})
  }}catch(error){for(const m of copies.values())m.dispose();throw error}
  look.materials=[...copies.values()]
  for(const p of look.parts)p.geometry.addEventListener('dispose',look.onSpent as never)
  return look
 }
 /** An owner can confirm a new viewer's request only while the original mesh is still in this scene. */
 sourcePresent(scene:Scene){
  if(this.spent.size)return false
  for(let n:Object3D|null|undefined=this.source?.deref();n;n=n.parent)if(n===scene)return true
  return false
 }
 main=0
 toModel=new Matrix4()
 ankle=0
 hip=0
 private materials:Material[]=[]

 /**
  * The face at rest. The avatar may be in the middle of a blink or a word when its look is taken, so for the first
  * seconds each shape keeps the smallest value seen: a blink opens again, a smile that never moves stays.
  */
 settle(){
  if(!this.settleUntil)return
  if(performance.now()>this.settleUntil){for(const p of this.parts)p.from=null;this.settleUntil=0;return}
  for(const p of this.parts){
   const now=p.from?.morphTargetInfluences
   if(!now||!p.morph)continue
   for(let i=0;i<p.morph.length;i++)if(Math.abs(now[i])<Math.abs(p.morph[i]))p.morph[i]=now[i]
  }
 }

 /** Validate once before publishing. The stand consumes that same puppet. */
 prepare(){this.first??=new Puppet(this)}
 puppet(){const p=this.first;this.first=null;return p??new Puppet(this)}

 dispose(){
  this.first?.dispose();this.first=null
  for(const x of this.materials)x.dispose()
  for(const p of this.parts){
   p.geometry.removeEventListener('dispose',this.onSpent as never)
   // its owner has let go of it already (and drawing the look brought it back to the GPU): nobody else will free it
   if(this.spent.delete(p.geometry))p.geometry.dispose()
   p.from=null
  }
 }
}

/** which way a part of the body has turned from its rest, in the world (false: leave it as it hangs) */
export type Turns=(key:string,out:Quaternion)=>boolean
export type TorsoTurns=(i:number,n:number,out:Quaternion)=>boolean

/** One drawing of a look. It is in the scene only while a render runs (see Stage): nothing that searches the scene finds it. */
export class Puppet{
 readonly root=new Group()
 readonly rig:PreparedRig
 readonly info:Info
 private nodes:Object3D[]=[]
 private meshes:Mesh[]=[]
 private skeletons:Skeleton[]
 private keyOf=new Map<number,{key:string;torso:number;rest:Quaternion}>()
 private torsoCount:number
 private model:Quaternion[]
 private hipsParentInv=new Matrix4()
 private yaw0:number
 private head:Object3D
 /** the outlines (MToon draws them as a second, inside-out skin): seen from inside they would fill the view */
 private lines:Material[]=[]
 /** where the ankles and the head are in the body's own space after solve() */
 readonly ankles=new Vector3();readonly headAt=new Vector3()
 constructor(readonly look:Look){
  look.nodes.forEach((n,i)=>{
   const o:Object3D=n.bone?new Bone():new Object3D()
   o.name=n.name;o.position.copy(n.p);o.quaternion.copy(n.q);o.scale.copy(n.s)
   this.nodes.push(o)
   if(n.parent<0){if(i===0)this.root.add(o);else this.nodes[0].add(o)}else this.nodes[n.parent].add(o)
  })
  this.skeletons=look.skeletons.map(s=>new Skeleton(s.bones.map(i=>this.nodes[i] as Bone),s.inverses))
  for(const p of look.parts){
   const o=p.skeleton>=0?new SkinnedMesh(p.geometry,p.material as Material):new Mesh(p.geometry,p.material as Material)
   p.local.decompose(o.position,o.quaternion,o.scale)
   o.renderOrder=p.order;o.castShadow=p.cast;o.receiveShadow=p.receive;o.frustumCulled=false
   o.raycast=()=>{}
   if(p.morph)o.morphTargetInfluences=p.morph
   this.nodes[p.parent].add(o)
   this.meshes.push(o)
  }
  this.root.updateMatrixWorld(true)
  let body:SkinnedMesh|null=null
  look.parts.forEach((p,i)=>{if(p.skeleton>=0){const o=this.meshes[i] as SkinnedMesh;o.bind(this.skeletons[p.skeleton],p.bind);if(p.skeleton===look.main&&!body)body=o}})
  const bones:Record<string,Bone>={}
  for(const [role,i] of Object.entries(look.roles))bones[role]=this.nodes[i] as Bone
  const sk=this.skeletons[look.main],undo=look.toModel.clone().invert()
  this.rig=prepareRig({mesh:body!,skeleton:{bones:sk.bones,boneInverses:sk.boneInverses.map(x=>x.clone().multiply(undo))} as unknown as Skeleton,bones,missing:[],supported:true} as HumanoidRig)
  this.info=authoringRig(this.rig) as unknown as Info
  this.info.soleY=0;this.info.ankleHeight=look.ankle;this.info.hipHeight=look.hip
  this.yaw0=restYaw(this.rig)
  this.head=bones.head
  const {keys,torso}=keyBones(this.rig,this.info),at=new Map(this.nodes.map((o,i)=>[o,i]))
  const face=new Quaternion().setFromAxisAngle(Y,-this.yaw0)
  const rest=(x:Bone)=>face.clone().multiply(this.rig.restRotations.get(x)!)
  for(const [key,x] of keys)this.keyOf.set(at.get(x)!,{key,torso:-1,rest:rest(x)})
  torso.forEach((x,i)=>this.keyOf.set(at.get(x)!,{key:'torso',torso:i,rest:rest(x)}))
  this.torsoCount=torso.length
  this.model=this.nodes.map(()=>new Quaternion())
  this.hipsParentInv.copy(bones.hips.parent!.matrixWorld).invert()
 }
 /** the hips at rest, in the body's own space (m of its file) */
 hipsRest(out:Vector3){return out.setFromMatrixPosition(this.rig.restWorld.get(this.rig.bones.hips)!)}

 /** Turn the bones. heading: the way the body faces; hips: where the pelvis is in the body's own space. */
 solve(heading:number,turns:Turns,torso:TorsoTurns,hips:Vector3){
  const toModel=q2.setFromAxisAngle(Y,this.yaw0-heading)
  this.look.nodes.forEach((n,i)=>{
   const o=this.nodes[i],mine=this.model[i],k=this.keyOf.get(i)
   const parent=n.parent<0?null:this.model[n.parent]
   if(k&&(k.torso>=0?torso(k.torso,this.torsoCount,mine):turns(k.key,mine))){
    mine.premultiply(toModel).multiply(k.rest)
    o.quaternion.copy(mine)
    if(parent)o.quaternion.premultiply(q.copy(parent).invert())
   }else{
    o.quaternion.copy(n.q)
    mine.copy(n.q);if(parent)mine.premultiply(parent)
   }
  })
  this.rig.bones.hips.position.copy(hips).applyMatrix4(this.hipsParentInv)
  this.headless(false)
  this.root.position.set(0,0,0);this.root.quaternion.identity();this.root.scale.setScalar(1)
  this.root.updateMatrixWorld(true)
  const l=v.setFromMatrixPosition(this.rig.bones.leftFoot.matrixWorld).y,r=v.setFromMatrixPosition(this.rig.bones.rightFoot.matrixWorld).y
  this.ankles.set(0,Math.min(l,r),0)
  this.headAt.setFromMatrixPosition(this.head.matrixWorld)
 }
 /** The matrix that stands the solved body at a point: ankles `lift` above where they are when it stands. */
 stand(out:Matrix4,feet:Vector3,heading:number,scale:number,lift:number){
  q.setFromAxisAngle(Y,heading-this.yaw0)
  return out.compose(v.set(feet.x,feet.y+lift+scale*(this.info.ankleHeight-this.ankles.y),feet.z),q,one.setScalar(scale))
 }
 /** fold the head away (the hair and the face hang from it), for the eyes inside it */
 headless(on:boolean){const s=this.look.nodes[this.look.roles.head].s;this.head.scale.copy(s).multiplyScalar(on?1e-4:1)}
 /** This drawing is somebody's own body: its outlines can be switched without touching the others'. */
 ownLines(){
  const made=new Map<Material,Material>()
  const own=(x:Material)=>{if(!(x as Material&{isOutline?:boolean}).isOutline)return x;let c=made.get(x);if(!c){c=x.clone();made.set(x,c);this.lines.push(c)}return c}
  for(const o of this.meshes)o.material=Array.isArray(o.material)?o.material.map(own):own(o.material)
 }
 place(world:Matrix4,headless=false){
  this.headless(headless)
  for(const x of this.lines)x.visible=!headless
  world.decompose(this.root.position,this.root.quaternion,this.root.scale)
  this.root.updateMatrixWorld(true)
  for(const s of this.skeletons)s.update()
 }
 enter(scene:Scene){if(this.root.parent!==scene)scene.add(this.root)}
 leave(){this.root.removeFromParent()}
 dispose(){this.leave();for(const s of this.skeletons)s.dispose();for(const x of this.lines)x.dispose()}
}

const base=new Quaternion(),X=new Vector3(1,0,0),Z=new Vector3(0,0,1),e=new Quaternion()
const arm={left:new Quaternion(),right:new Quaternion()},from=new Vector3(),target=new Vector3(),restHips=new Vector3()
/** Standing at ease on the stand: arms down, fingers a little bent, breathing. */
export function atEase(p:Puppet,heading:number,t:number){
 base.setFromAxisAngle(Y,heading)
 const L=p.info.limbs
 const breath=Math.sin(t*1.5),sway=Math.sin(t*0.31)
 for(const side of ['left','right'] as const){
  const s=side==='left'?1:-1
  // from the way the file holds its arms (T or A) to hanging a little away from the body
  from.copy(Y).applyQuaternion(L[side].upperRest)
  arm[side].setFromUnitVectors(from,target.set(s*(0.2+0.006*breath),-0.975,0.03).normalize())
 }
 const turns:Turns=(key,out)=>{
  const side=key.startsWith('left')?'left':key.startsWith('right')?'right':null
  if(key==='head')out.setFromAxisAngle(Y,0.1*sway).multiply(e.setFromAxisAngle(X,0.02+0.008*breath))
  else if(key==='neck')out.setFromAxisAngle(Y,0.05*sway)
  else if(!side||/Leg|Foot|Toes/.test(key))out.identity()
  else if(key.endsWith('Shoulder'))out.setFromAxisAngle(Z,(side==='left'?1:-1)*0.012*breath)
  else{
   const s=side==='left'?1:-1
   out.copy(arm[side])
   if(!key.endsWith('UpperArm'))out.premultiply(e.setFromAxisAngle(X,-0.16))
   const f=key.split(':')
   if(f.length===3&&f[1]!=='thumb')out.premultiply(e.setFromAxisAngle(Z,-s*(0.22+0.2*Number(f[2])+(f[1]==='little'?0.08:0))))
  }
  out.premultiply(base)
  return true
 }
 const torso:TorsoTurns=(i,n,out)=>{out.setFromAxisAngle(X,-0.012*breath*(i+1)/n).premultiply(base);return true}
 p.solve(heading,turns,torso,p.hipsRest(restHips))
}
