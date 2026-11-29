export const MAX_ACTIVITY_FILE_BYTES=25*1024*1024;
const MAX_ROUTE_POINTS=1000;
const MAX_LAPS=500;
const children=(el,name)=>Array.from(el?.children||[]).filter(child=>child.localName===name);
const child=(el,name)=>children(el,name)[0];
const data=(el,name)=>child(el,name)?.textContent.trim();
function number(value,min,max){
 if(value===null||value===undefined||!String(value).trim())return null;
 const parsed=Number(value);
 return Number.isFinite(parsed)&&parsed>=min&&parsed<=max?parsed:null;
}
function date(value){
 const time=Date.parse(value);
 return Number.isFinite(time)?new Date(time).toISOString():null;
}
function coords(lat,lon){
 const a=number(lat,-90,90),b=number(lon,-180,180);
 return a===null||b===null?null:[Number(a.toFixed(5)),Number(b.toFixed(5))];
}
function trackSegments(track,pointName,readPosition,readPointTime){
 const points=children(track,pointName);
 const segments=[];
 let active=[],startedAt=null;
 for(const point of points){
  startedAt??=date(readPointTime(point));
  const position=readPosition(point);
  if(position)active.push(position);
  else{
   if(active.length)segments.push(active);
   active=[];
  }
 }
 if(active.length)segments.push(active);
 return {segments,startedAt};
}
function simplifyRoute(segments){
 const tracks=segments.filter(segment=>segment.length>=2);
 if(tracks.length>MAX_ROUTE_POINTS/2)throw Error('El archivo tiene demasiados tramos separados.');
 const spare=MAX_ROUTE_POINTS-tracks.length*2;
 const intermediate=tracks.reduce((sum,segment)=>sum+segment.length-2,0);
 if(intermediate<=spare)return tracks;
 let remaining=spare;
 return tracks.map(segment=>{
  const saved=Math.min(remaining,Math.round(spare*(segment.length-2)/intermediate));
  remaining-=saved;
  return Array.from({length:saved+2},(_,i)=>segment[Math.round(i*(segment.length-1)/(saved+1))]);
 });
}
function readTcx(root){
 const activities=children(child(root,'Activities'),'Activity');
 if(activities.length!==1)throw Error('Exporta un TCX con una sola actividad de Garmin.');
 const activity=activities[0];
 const entries=children(activity,'Lap');
 if(entries.length>MAX_LAPS)throw Error('El archivo contiene más de 500 vueltas.');
 const laps=[],segments=[];
 let startedAt=date(data(activity,'Id'));
 entries.forEach((lap,index)=>{
  const seconds=number(data(lap,'TotalTimeSeconds'),0,604800);
  const meters=number(data(lap,'DistanceMeters'),0,10000000);
  const average=number(data(child(lap,'AverageHeartRateBpm'),'Value'),25,250);
  const peak=number(data(child(lap,'MaximumHeartRateBpm'),'Value'),25,250);
  const intensity=data(lap,'Intensity');
  const start=date(lap.getAttribute('StartTime'));
  startedAt??=start;
  if([seconds,meters,average,peak].some(value=>value!==null)){
   laps.push({number:index+1,seconds,meters,average,peak,recovery:/^resting$/i.test(intensity||'')});
  }
  for(const track of children(lap,'Track')){
   const parsed=trackSegments(track,'Trackpoint',point=>{
    const position=child(point,'Position');
    return coords(data(position,'LatitudeDegrees'),data(position,'LongitudeDegrees'));
   },point=>data(point,'Time'));
   startedAt??=parsed.startedAt;
   segments.push(...parsed.segments);
  }
 });
 return {format:'TCX',startedAt,cycling:/bik|cycl/i.test(activity.getAttribute('Sport')||''),laps,segments};
}
function readGpx(root){
 const segments=[],tracks=children(root,'trk');
 let startedAt=null;
 const parse=(track,pointName)=>{
  const result=trackSegments(track,pointName,point=>coords(point.getAttribute('lat'),point.getAttribute('lon')),point=>data(point,'time'));
  startedAt??=result.startedAt;
  segments.push(...result.segments);
 };
 if(tracks.length)for(const track of tracks)for(const segment of children(track,'trkseg'))parse(segment,'trkpt');
 else for(const route of children(root,'rte'))parse(route,'rtept');
 return {format:'GPX',startedAt:startedAt??date(data(child(root,'metadata'),'time')),cycling:false,laps:[],segments};
}
export function parseActivityFile(xml){
 if(typeof xml!=='string'||/<!DOCTYPE|<!ENTITY/i.test(xml))throw Error('El archivo de actividad no es válido.');
 const doc=new DOMParser().parseFromString(xml,'application/xml');
 if(doc.getElementsByTagNameNS('*','parsererror').length)throw Error('No se ha podido leer el archivo.');
 const root=doc.documentElement;
 let result;
 if(root?.localName==='gpx')result=readGpx(root);
 else if(root?.localName==='TrainingCenterDatabase')result=readTcx(root);
 else throw Error('Selecciona un archivo GPX o TCX exportado desde Garmin Connect.');
 result.segments=simplifyRoute(result.segments);
 if(!result.segments.length&&!result.laps.length)throw Error('El archivo no contiene trazado ni vueltas con datos.');
 return result;
}
export function projectActivityRoute(segments,width,height,padding){
 const first=segments[0]?.[0];
 if(!first)return [];
 const [lat,lon]=first;
 const longitudeScale=Math.cos(lat*Math.PI/180);
 const points=segments.map(segment=>segment.map(([latitude,longitude])=>[
  (((longitude-lon+540)%360)-180)*longitudeScale,lat-latitude
 ]));
 const flat=points.flat();
 const minX=Math.min(...flat.map(([x])=>x)),maxX=Math.max(...flat.map(([x])=>x));
 const minY=Math.min(...flat.map(([,y])=>y)),maxY=Math.max(...flat.map(([,y])=>y));
 const spanX=maxX-minX,spanY=maxY-minY;
 const scale=Math.min((width-padding*2)/Math.max(spanX,1e-8),(height-padding*2)/Math.max(spanY,1e-8));
 return points.map(segment=>segment.map(([x,y])=>[
  width/2+(x-(minX+maxX)/2)*scale,height/2+(y-(minY+maxY)/2)*scale
 ]));
}
