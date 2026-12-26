import {DataStore} from './market.js'
import {compute,readPack} from './client.js'

const store=new DataStore(readPack)
self.onmessage=async({data:{id,kind,payload}})=>{
  try{self.postMessage({id,result:await compute(store,kind,payload)})}
  catch(e){self.postMessage({id,error:e.message})}
}
