import type {Scene} from 'three'
import type {Look} from './look'

// The model stays private to this module and scene. A short grace period covers a host remount.
// A placement ID and a fresh display key are also required, even if a host reuses the same scene.
interface Kept{key:string;look:Look;timer:ReturnType<typeof setTimeout>|null}
const scenes=new WeakMap<Scene,Map<string,Kept>>()
const CLEARED_MS=2500,UNMOUNTED_MS=4000

function drop(map:Map<string,Kept>,id:string,k:Kept){
 if(k.timer)clearTimeout(k.timer)
 if(map.get(id)!==k)return
 map.delete(id)
 k.look.dispose()
}
function later(map:Map<string,Kept>,id:string,k:Kept,ms:number){
 if(k.timer)clearTimeout(k.timer)
 k.timer=setTimeout(()=>drop(map,id,k),ms)
}

export function kept(scene:Scene,id:string,key:string|null):Look|null{
 const map=scenes.get(scene),k=map?.get(id)
 if(!map||!k)return null
 if(key===k.key){
  if(k.timer){clearTimeout(k.timer);k.timer=null}
  return k.look
 }
 if(key===null){if(!k.timer)later(map,id,k,CLEARED_MS)}
 else drop(map,id,k)
 return null
}
export function keep(scene:Scene,id:string,key:string,look:Look){
 let map=scenes.get(scene)
 if(!map)scenes.set(scene,map=new Map())
 const old=map.get(id)
 if(old?.look===look){if(old.timer)clearTimeout(old.timer)}
 else if(old)drop(map,id,old)
 map.set(id,{key,look,timer:null})
}
export function unmounted(scene:Scene,id:string){
 const map=scenes.get(scene),k=map?.get(id)
 if(map&&k)later(map,id,k,UNMOUNTED_MS)
}
export function clearLook(scene:Scene,id:string){
 const map=scenes.get(scene),k=map?.get(id)
 if(map&&k)drop(map,id,k)
}
