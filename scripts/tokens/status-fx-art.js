// Diseños V4 de los doce estados (MTROL-Estados-MASTER, src/fx.js). Arte procedural aprobado:
// no cambiar formas, colores ni tiempos sin una referencia visual nueva.
//
// Diferencias con el original, sin efecto en la imagen: la roca y la llama se reutilizan
// entre tokens en vez de recalcularse.
//
// - paint(ctx, segundos, estados, rostro, imagen, transcurrido): capa de 384 × 384 px.
// - statue(imagen): textura de piedra de 512 × 512 px; draw(0..1) la hace avanzar.
// - fit(imagen): [centro x, centro y, alto] de la figura, en fracciones de la imagen.

export function paint(c,t,states,face={},img=null,elapsed=10){
 const tau=2*Math.PI,S=Math.sin,C=Math.cos,R=n=>Math.abs(S(n*452.43)*43251)%1;
 c.clearRect(0,0,384,384); c.save(); c.translate(192,192);c.lineJoin=c.lineCap='round';
 function stroke(points,col,w,blur=0){
  c.beginPath();for(const p of points)c.lineTo(...p);c.strokeStyle=col;c.lineWidth=w;c.shadowColor=col;c.shadowBlur=blur;c.stroke();c.shadowBlur=0;
 }
 if(states.includes('dormido')){
  for(let j=0;j<6;j++){
   const p=(t/3+j/6)%1,x=27+48*p+9*S(t*2+j),y=-64-112*p,r=(6+R(j+8)*10)*(.45+p);
   c.globalAlpha=Math.min(1,p*7,(1-p)*6);
   let g=c.createRadialGradient(x,y,0,x,y,r);
   g.addColorStop(0,'#647ffa18');g.addColorStop(.75,'#669afb55');g.addColorStop(1,'#a0eeffe6');
   c.fillStyle=g;c.beginPath();c.arc(x,y,r,0,tau);c.fill();
   c.strokeStyle='#c8f5ff';c.lineWidth=1.3;c.beginPath();c.arc(x,y,r*.74,3.6,4.7);c.stroke();
   c.fillStyle='#fff';c.beginPath();c.arc(x-r*.39,y-r*.45,r*.12,0,tau);c.fill()
  }
 }
 if(states.includes('aturdido')){
  const stars=[];
  for(let j=0;j<3;j++){
   let a=t*tau/2.4+j*tau/3;
   const at=b=>[72*C(b),-144+14*S(b)+5*C(b)+4*S(t*tau/2.4)];
   for(let k=1;k<=16;k++){c.globalAlpha=(1-k/17)*.85;stroke([at(a-k*.064),at(a-(k-1)*.064)],'#ffcf58',2.5*(1-k/18))}
   stars.push([a,...at(a)])
  }
  for(let [a,x,y] of stars){
   c.save();c.translate(x,y);c.rotate(a*.99);c.globalAlpha=.86+.14*S(a);
   let r=14+3*S(a),g=c.createLinearGradient(-r,-r,r,r);
   ['#fffde4','#ffe684','#e78914'].forEach((s,i)=>g.addColorStop(i/2,s));
   c.beginPath();for(let i=0;i<10;i++){let b=i*tau/10,l=i%2?r*.48:r;c.lineTo(C(b)*l,S(b)*l)}
   c.closePath();c.fillStyle=g;c.shadowColor='#ffaf18';c.shadowBlur=6;c.fill();c.strokeStyle='#fff3aa';c.lineWidth=1.2;c.stroke();c.restore()
  }
 }
 c.globalAlpha=1;
 const has=k=>states.includes(k),loop=(i,s)=>((t/s+R(i+43))%1);
 function fog(x,y,r,col,a){
  const g=c.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,col);g.addColorStop(1,col+'00');c.globalAlpha=a;c.fillStyle=g;c.fillRect(x-r,y-r,2*r,2*r);c.globalAlpha=1
 }
 function shape(points,fill,edge){
  c.beginPath();points.forEach(p=>c.lineTo(...p));c.closePath();c.fillStyle=fill;c.fill();if(edge){c.strokeStyle=edge;c.lineWidth=1;c.stroke()}
 }
 if(has('envenenado')){
  for(let i=0;i<42;i++){
   let p=loop(i,2.7),x=(i%2?1:-1)*(35+38*R(i)+17*S(8*p+i)),y=106-219*p;
   fog(x,y,14+p*24,i%3?'#7dd83a':'#397b15',.4*S(p*Math.PI));
   if(i%4===0){c.globalAlpha=S(p*Math.PI);c.beginPath();c.arc(x,y,2+R(i)*4,0,tau);c.strokeStyle='#ccff67';c.stroke();c.globalAlpha=1}
  }
 }
 if(has('congelado')||has('quemado')||has('sangrado')){
 const model=profile(img);
 if(has('congelado')){
  c.save();
  const age=Math.min(1,elapsed/1.55);
  c.beginPath();c.rect(-190,130-age*280,380,300);c.clip();
  c.drawImage(model.ice,-192,-192);
  for(let i=0;i<26;i++){
   let p=loop(i,3),y=p*264-139,x=(R(i+8)-.5)*model.width*2.2;
   fog(x,y,5,'#bcfaff',.6);stroke([[x,y],[x+1,y+1]],'#efffff',1.6)
  }
  for(let i=0;i<6;i++){
   const [x,y]=model.rim[i*3],r=10*Math.pow(Math.max(0,C(2.7*t+i*2)),8);
   if(r>.2){fog(x,y,r*2,'#96faff',.9);stroke([[x-r,y],[x+r,y]],'#fff',1);stroke([[x,y-r],[x,y+r]],'#fff',1)}
  }
  c.restore()
 }
 if(has('quemado')){
  c.save();c.globalCompositeOperation='lighter';
  for(let j=0;j<2;j++)fog((j?1:-1)*model.width*.57,33,92,'#f54206',.3+.05*S(t*7+j));
  flame(c,t,model);
  for(let i=0;i<35;i++){
   let p=loop(i,1.45),x=(R(i+4)-.5)*model.width*2+9*S(i+p*7),y=90-80*R(i)-158*p;
   c.globalAlpha=S(p*Math.PI);stroke([[x,y],[x+S(i+p*7),y-2-3*R(i)]],'#ffad48',1.3,3)
  }
  c.restore()
 }
 if(has('sangrado')){
  for(let i=0;i<7;i++){
   const p=(t/2.28+i*.382)%1,[x,y]=model.wounds[i],q=Math.min(1,Math.max(0,(p-.28)/.39)),d=108+R(i)*12-y;
   c.save();c.translate(x,y);c.globalAlpha=Math.min(1,p*10,(1-p)*6);
   fog(0,0,13,'#77020f',.65);
   c.globalAlpha=Math.min(1,p*10,(1-p)*6);
   const trail=Math.min(1,p/.28)*16;
   stroke([[0,0],[2,trail*.52],[1,trail]],'#560515',4);
   stroke([[0,0],[2,trail*.52],[1,trail]],'#df1933',1.65);
   if(p<.67){
    c.translate(1,trail+(d-trail)*q*q);
    c.scale(.65+.35*S(i*7)**2,Math.min(1,p*6)*(1+q*.48));
    const g=c.createRadialGradient(-1.6,-1,0,0,0,6);g.addColorStop(0,'#ff4552');g.addColorStop(.55,'#ce0922');g.addColorStop(1,'#650618');
    c.beginPath();c.moveTo(0,-9);c.bezierCurveTo(-1,-4,-10,5,0,6);c.bezierCurveTo(10,5,1,-4,0,-9);c.fillStyle=g;c.fill();stroke([[-2,0],[-2,1.4]],'#ffb4ad',1.2)
   }else{
    let a=(p-.67)/.33;c.translate(1,d);
    c.beginPath();c.ellipse(0,0,6+11*Math.sqrt(a),2+3*a,0,0,tau);c.fillStyle='#8d0315';c.fill();stroke([[-5,-1],[2,-1.5]],'#e43743',1);
    for(let j=0;j<5;j++){
     let dx=(R(i*6+j)-.5)*48*a,dy=-S(a*Math.PI)*(6+R(j)*14);
     stroke([[dx,dy],[dx+1,dy+1]],'#d60b26',2)
    }
   }c.restore()
  }
 }
 }
 c.save();c.translate(Number(face.x)||0,Number(face.y)||0);
 if(has('silenciado')){
  c.save();c.translate(0,-78);fog(0,0,31,'#51278a',.88);
  c.rotate(t*.65);
  for(let j=0;j<6;j++){
   c.rotate(tau/6);stroke([[17,-8],[20,0],[17,8]],'#e4baff',1.8,4);stroke([[24,-2],[27,0],[24,2]],'#ae7bea',1.4)
  }
  c.restore();stroke([[-10,-88],[10,-68]],'#f2d8ff',3,5);stroke([[10,-88],[-10,-68]],'#f2d8ff',3,5)
 }
 if(has('cegado')){
  for(let i=0;i<30;i++){
   let p=loop(i,1.9);fog(85*(p-.5),-93+5*S(i+8*p),11+R(i)*10,i%4?'#080611':'#443358',.93*S(Math.PI*p))
  }
 }
 c.restore();
 if(has('inmovilizado')){
  for(let side of [-1,1]){
   for(let i=0;i<12;i++){
    c.save();c.translate(side*(9+i*9),50+64*(i/11)**2+2*S(3*t+i*.4));c.rotate(side*(.12+i*.085));
    for(const [w,col] of [[5,'#12151b'],[3,'#8996a3'],[1,'#f6f2de']]){
     c.beginPath();c.ellipse(0,0,8,i%2?2:5,0,0,tau);c.strokeStyle=col;c.lineWidth=w;c.stroke()
    }c.restore()
   }
   fog(side*108,114,20,'#101016',.95)
  }
 }
 if(has('asustado')){
  for(let i=0;i<3;i++){
   let x=(i-1)*88,y=(i===1?-137:-57)+10*S(t*2+i);
   for(let j=18;j>=0;j--)fog(x+S(j*.35+t*3)*j*.76,y+j*4,27-j*.7,j%3?'#160f24':'#60378e',.65-j*.035);
   for(let d of [-1,1])stroke([[x+5*d,y],[x+12*d,y-4]],'#e6adff',2.4,6)
  }
 }
 if(has('confundido')){
  for(let j=0;j<2;j++){
   let pts=[];for(let i=0;i<=96;i++){
    let r=i*.285,a=t*3+i*.16+j*Math.PI;pts.push([(j?1:-1)*34+r*C(a),-138+6*S(t*3+j*3)+r*S(a)*.8])
   }stroke(pts,j?'#64e1dd':'#cb94ff',3,5)
  }
 }
 c.restore()
}
// La roca de una imagen se calcula una vez; cada token lleva su propia transición.
const rocks=new WeakMap();
export function statue(img){
 const w=512,h=512,make=()=>{const e=document.createElement('canvas');e.width=w;e.height=h;return e.getContext('2d')};
 if(!rocks.has(img))rocks.set(img,carve(img,w,h,make));
 const {rock,edge}=rocks.get(img),out=make();
 return {canvas:out.canvas,draw(p){
  out.clearRect(0,0,w,h);out.drawImage(rock.canvas,0,0);
  if(p>=1)return;
  out.save();out.beginPath();out.moveTo(0,h);
  edge.forEach((v,i)=>out.lineTo(i*2,580-650*p+v));out.lineTo(w,h);out.closePath();
  out.globalCompositeOperation='destination-in';out.fill();
  out.globalCompositeOperation='source-atop';out.strokeStyle='#efe7d7ad';out.lineWidth=5;out.stroke();out.restore()
 }}
}
function carve(img,w,h,make){
 const rock=make();
 rock.drawImage(img,0,0,w,h);
 const pic=rock.getImageData(0,0,w,h),d=pic.data,L=new Float32Array(w*h);
 let seed=77;const rnd=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
 for(let i=0;i<L.length;i++)L[i]=d[4*i]*.28+d[4*i+1]*.57+d[4*i+2]*.15;
 const grid=Float32Array.from({length:65536},()=>rnd()-.5);
 function noise(x,y,k){
  x/=k;y/=k;const i=Math.floor(x)+256*Math.floor(y),a=x%1,b=y%1;
  return (grid[i]*(1-a)+grid[i+1]*a)*(1-b)+(grid[i+256]*(1-a)+grid[i+257]*a)*b
 }
 for(let i=0;i<L.length;i++){
  if(!d[4*i+3])continue;
  const x=i%w,y=i>>9,relief=(L[i-1]||0)+(L[i-w]||0)-(L[i+1]||0)-(L[i+w]||0);
  const v=43+158*Math.pow(L[i]/255,.7)+relief*.28+noise(x,y,27)*29+noise(x,y,6)*36+noise(x,y,3)*26+(rnd()-.5)*41;
  d[i*4]=v*.98;d[i*4+1]=v;d[i*4+2]=v*1.025;
 }
 rock.putImageData(pic,0,0);rock.globalCompositeOperation='source-atop';
 function fissure(x,y,a,n,size){
  const pts=[[x,y]];
  for(let i=0;i<n;i++){
   const b=a+(rnd()-.5)*1.8;x+=Math.cos(b)*6;y+=Math.sin(b)*6;pts.push([x,y]);
   if(i===5&&n>10)fissure(x,y,a+1.2,7,.85)
  }
  for(const [offset,col] of [[1.4,'#ffffff78'],[0,'#17191cce']]){
   rock.strokeStyle=col;rock.lineWidth=size;rock.beginPath();for(const [x,y] of pts)rock.lineTo(x+offset,y+offset);rock.stroke()
  }
 }
 for(let i=0;i<29;i++)fissure(70+rnd()*355,rnd()*480,rnd()*6.28,8+rnd()*15,1+rnd()*.9);
 const edge=Array.from({length:257},(_,i)=>noise(i,0,16)*70+noise(i,0,4)*27+8*rnd());
 return {rock,edge}
}
const cache=new WeakMap();
export function fit(img){
 if(!img)return [.5,.5,1];
 if(cache.has(img))return cache.get(img);
 let result=[.5,.5,1];
 try{
 const e=document.createElement('canvas');e.width=e.height=128;
 const g=e.getContext('2d');g.drawImage(img,0,0,128,128);
 const a=g.getImageData(0,0,128,128).data;
 let top=128,bottom=0,xs=[];
 for(let y=0;y<128;y++){
 let row=[];for(let x=0;x<128;x++)if(a[(128*y+x)*4+3]>65)row.push(x);
 if(row.length>=3){top=Math.min(top,y);bottom=y;xs.push(row[Math.floor(row.length/2)])}
 }
 if(xs.length>6)result=[xs.sort((a,b)=>a-b)[Math.floor(xs.length/2)]/128,(top+bottom+1)/256,(bottom-top+1)/128]
 }catch{result=[.5,.5,1]}
 cache.set(img,result);return result
}
const profiles=new WeakMap(),fallback={};
function profile(img){
 const key=img||fallback;
 if(profiles.has(key))return profiles.get(key);
 const ice=document.createElement('canvas');ice.width=ice.height=384;
 const g=ice.getContext('2d');g.translate(192,192);
 let data;
 try{
 const [u,v,h]=fit(img),H=220/h,W=H*(img.naturalWidth||img.width)/(img.naturalHeight||img.height);
 g.drawImage(img,-u*W,-v*H,W,H);data=g.getImageData(0,0,384,384).data;
 }catch{ice.width=384;g.translate(192,192)}
 const span=(y)=>{
 let l=170,r=-170;
 if(data)for(let x=-154;x<=154;x++)if(data[((y+192)*384+x+192)*4+3]>85){l=Math.min(l,x);r=x}
 return l<r?[l,r]:[-39,39]
 };
 const width=Math.min(141,Math.max(62,...Array.from({length:22},(_,i)=>Math.max(...span(i*10-109).map(Math.abs))))+6);
 const wounds=[-47,-25,3,30,-8,12,-38].map((y,i)=>{
 let [l,r]=span(y),x=Math.round((l+r)/2+(i%2?1:-1)*(r-l)*(.16+.19*Math.abs(Math.sin(i))));
 if(data)for(let k=0;k<100;k++){const xx=x+(k%2?1:-1)*Math.floor(k/2);if(data[((y+192)*384+xx+192)*4+3]>160){x=xx;break}}
 return [x,y]
 });
 g.globalCompositeOperation='source-atop';g.fillStyle='#80e4ff68';g.fillRect(-192,-192,384,384);g.globalCompositeOperation='source-over';
 const rim=[];
 for(let j=0;j<20;j++){
  const a=j*Math.PI/10,cos=Math.cos(a),sin=Math.sin(a);
  rim.push([Math.sign(cos)*Math.abs(cos)**.54*(width+12+5*Math.sin(7*a)),Math.sign(sin)*Math.abs(sin)**.63*(128+6*Math.cos(9*a))])
 }
 function poly(ps,color,line){
  g.beginPath();ps.forEach(p=>g.lineTo(...p));g.closePath();g.fillStyle=color;g.fill();if(line){g.strokeStyle=line;g.lineWidth=1.2;g.stroke()}
 }
 const glass=g.createLinearGradient(-width,-100,width,100);
 for(const [i,col] of ['#eaffffb0','#3ebde734','#217fc13d','#93f4ff47','#317db6a8'].entries())glass.addColorStop(i/4,col);
 poly(rim,glass,'#d9ffff');
 const inner=rim.map(([x,y],j)=>[x*(.68+.16*Math.cos(j*5)),y*(.76+.12*Math.sin(j*2))]);
 for(let j=0;j<20;j++){
  let k=(j+1)%20;
  poly([rim[j],rim[k],inner[j]],['#c8ffffba','#59acdfa6','#e9ffffd6','#4989cc9a'][j%4],'#c4fbffaa');
  poly([inner[k],rim[k],inner[j]],j%2?'#126eb18c':'#d9ffff77','#ebffff66');
  poly([inner[k],inner[j],[8,15]],j%3?'#6edfff12':'#ddffff2e')
 }
 for(let j of [1,6,9,14,17]){
  let [x,y]=inner[j];g.beginPath();g.moveTo(x,y);
  for(let k=0;k<5;k++){x=x*.86+7*Math.sin(k*8+j);y=y*.87+6*Math.cos(k*4+j);g.lineTo(x,y)}
  g.strokeStyle='#d5ffffa8';g.lineWidth=1;g.stroke()
 }
 const model={ice,width,rim,wounds};profiles.set(key,model);return model
}
const field=Float32Array.from({length:65536},(_,i)=>((Math.abs(Math.sin(21.817*i)*73921.11)%1)*2-1));
function noise(a,b){
 const x=Math.floor(a),y=Math.floor(b),i=(x&255)+((y&255)<<8);
 let u=a-x,v=b-y;u=u*u*(3-2*u);v=v*v*(3-2*v);
 return (field[i]*(1-u)+field[(i+1)&65535]*u)*(1-v)+(field[(i+256)&65535]*(1-u)+field[(i+257)&65535]*u)*v
}
let fire,buf,fireTime,fireWidth;
function flame(c,t,m){
 if(!fire){const e=document.createElement('canvas');e.width=144;e.height=144;fire=e.getContext('2d');buf=fire.createImageData(144,144)}
 const d=buf.data,w=m.width;
 // Varios tokens quemados en el mismo cuadro comparten la misma llama.
 if(fireTime!==t||fireWidth!==w){
 fireTime=t;fireWidth=w;
 for(let j=0;j<144;j++)for(let i=0;i<144;i++){
  const x=(i-72)*2,y=(j-72)*2,k=(j*144+i)*4;
  const u=noise(x/29,y/58+t*2.1),v=noise(x/13+u,y/25+t*4.5);
  const a=Math.abs(x+u*23+v*9+7*Math.sin(y*.08+t*5))/w,b=(y+14)/112;
  let z=.97-Math.abs(a-.52)*1.51-Math.max(0,-b+.34)*.81-Math.max(0,b-.82)*4.8+.67*u+.36*v+.19*noise(x/6+v,y/14+t*6);
  if(z<.31){d[k+3]=0;continue}
  z-=.31;d[k]=255;d[k+1]=25+z*281;d[k+2]=Math.max(0,z-.56)*295;d[k+3]=Math.min(224,z*650)
 }
 fire.putImageData(buf,0,0);
 }
 c.drawImage(fire.canvas,-144,-144,288,288)
}
