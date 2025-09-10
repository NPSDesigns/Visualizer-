
/* Rainbow Beat Visualizer
   - Tap to cycle ~24 visual modes
   - Uses Web Audio Analyser + microphone
   - Uses device motion to nudge visuals with simple physics
   - Black background to pop on OLED
*/
const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d', { alpha: false });
let DPR = Math.max(1, Math.min(2, devicePixelRatio || 1));

let w=0,h=0; let cx=0, cy=0;
function resize(){
  w = canvas.clientWidth; h = canvas.clientHeight;
  canvas.width = Math.floor(w * DPR); canvas.height = Math.floor(h * DPR);
  ctx.setTransform(DPR,0,0,DPR,0,0);
  cx=w/2; cy=h/2;
}
addEventListener('resize', resize, {passive:true});
resize();

// Snackbar helper
const snackbar = document.getElementById('snackbar');
function toast(msg, ms=1800){
  snackbar.textContent = msg;
  snackbar.style.opacity = '1';
  snackbar.style.transform = 'translateX(-50%) translateY(0)';
  clearTimeout(toast._t);
  toast._t = setTimeout(()=>{
    snackbar.style.opacity='0';
    snackbar.style.transform = 'translateX(-50%) translateY(8px)';
  }, ms);
}

// Help sheet
const sheet = document.getElementById('sheet');
document.getElementById('infoBtn').addEventListener('click', ()=> sheet.hidden = false);
document.getElementById('closeSheet').addEventListener('click', ()=> sheet.hidden = true);

// Material ripple on tap + mode switching
let mode = 0;
const TOTAL_MODES = 24;

function rippleAt(x,y){
  const r = document.createElement('div');
  r.className = 'ripple';
  r.style.left = x+'px';
  r.style.top = y+'px';
  const maxDim = Math.max(w,h);
  r.style.width = r.style.height = maxDim+'px';
  document.body.appendChild(r);
  r.addEventListener('animationend', ()=> r.remove());
}

addEventListener('click', (e)=>{
  // avoid clicks on FABs toggling modes
  const t = e.target.closest('.fab,.md-btn,#closeSheet,#infoBtn,#micBtn,#permBtn,.sheet-card');
  if(t) return;
  rippleAt(e.clientX, e.clientY);
  mode = (mode + 1) % TOTAL_MODES;
  toast(`Mode ${mode+1}/${TOTAL_MODES}`);
});

// Audio setup
let audioCtx, analyser, dataFreq, dataTime, micStream;
const micBtn = document.getElementById('micBtn');
micBtn.addEventListener('click', async ()=>{
  try{
    if(!audioCtx){
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    if(audioCtx.state === 'suspended'){
      await audioCtx.resume();
    }
    if(!micStream){
      micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false });
      const src = audioCtx.createMediaStreamSource(micStream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 2048; // power of 2
      analyser.smoothingTimeConstant = 0.8;
      src.connect(analyser);
      dataFreq = new Uint8Array(analyser.frequencyBinCount);
      dataTime = new Uint8Array(analyser.fftSize);
      micBtn.classList.add('on');
      toast('Microphone on');
    }else{
      // toggle off
      micStream.getTracks().forEach(t=>t.stop());
      micStream = null;
      micBtn.classList.remove('on');
      toast('Microphone off');
    }
  }catch(err){
    console.error(err);
    toast('Mic permission denied');
  }
});

// Motion permission (iOS)
const permBtn = document.getElementById('permBtn');
permBtn.addEventListener('click', async ()=>{
  try{
    if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
      const res = await DeviceMotionEvent.requestPermission();
      if(res === 'granted'){ motionEnabled = true; permBtn.classList.add('on'); toast('Motion enabled'); }
      else toast('Motion permission denied');
    } else {
      motionEnabled = true; permBtn.classList.add('on'); toast('Motion enabled');
    }
  }catch(e){ console.warn(e); toast('Motion not available'); }
});

// Motion physics
let motionEnabled = false;
let gravity = {x:0, y:0};      // filtered tilt vector
let velocity = {x:0, y:0};     // parallax velocity
let offset = {x:0, y:0};       // parallax offset

function onMotion(e){
  if(!motionEnabled) return;
  const ax = (e.accelerationIncludingGravity?.x || 0);
  const ay = (e.accelerationIncludingGravity?.y || 0);
  // low-pass filter to smooth
  gravity.x = gravity.x*0.9 + ax*0.1;
  gravity.y = gravity.y*0.9 + ay*0.1;
}
addEventListener('devicemotion', onMotion);

// Color helpers
function hsv(h,s,v){
  let f=(n,k=(n+h/60)%6)=>v-v*s*Math.max(Math.min(k,4-k,1),0);
  return `rgb(${f(5)*255|0},${f(3)*255|0},${f(1)*255|0})`;
}
function rainbow(t){ return hsv((t*360)%360, 1, 1); }

// Utility: get audio levels
function sampleAudio(){
  let level=0, bass=0, mid=0, treble=0;
  if(analyser){
    analyser.getByteFrequencyData(dataFreq);
    analyser.getByteTimeDomainData(dataTime);
    // compute broad bands
    const N = dataFreq.length;
    const bassEnd = Math.floor(N*0.12);
    const midEnd = Math.floor(N*0.5);
    let sb=0, sm=0, st=0, sl=0;
    for(let i=0;i<N;i++){
      const v = dataFreq[i]/255;
      if(i<bassEnd) sb+=v;
      else if(i<midEnd) sm+=v;
      else st+=v;
    }
    for(let i=0;i<dataTime.length;i++){
      sl += Math.abs(dataTime[i]-128)/128;
    }
    level = sl / dataTime.length;
    bass = sb / bassEnd;
    mid = sm / (midEnd-bassEnd);
    treble = st / (N-midEnd);
  }else{
    // idle animation when no mic
    const t = performance.now()/1000;
    level = (Math.sin(t*2)+1)/6 + 0.05;
    bass = (Math.sin(t*1.3)+1)/2;
    mid = (Math.sin(t*0.7+1)+1)/2;
    treble = (Math.sin(t*2.3+2)+1)/2;
  }
  return {level,bass,mid,treble};
}

// Draw helpers
function clear(){
  // subtle vignette trail for motion blur
  ctx.fillStyle = 'rgba(0,0,0,0.2)';
  ctx.fillRect(0,0,w,h);
}

// Physics step
function stepPhysics(){
  // acceleration proportional to gravity (tilt), apply spring back to center
  const stiffness = 0.02;
  const damping = 0.88;
  const accel = { x: gravity.x*0.05 - offset.x*stiffness, y: -gravity.y*0.05 - offset.y*stiffness };
  velocity.x = (velocity.x + accel.x) * damping;
  velocity.y = (velocity.y + accel.y) * damping;
  offset.x += velocity.x;
  offset.y += velocity.y;
  // clamp offset
  const maxOff = Math.min(w,h)*0.15;
  offset.x = Math.max(-maxOff, Math.min(maxOff, offset.x));
  offset.y = Math.max(-maxOff, Math.min(maxOff, offset.y));
}

// Visual modes (24)
const visuals = [];

// 1. Radial bars
visuals.push(function radialBars(t,a){
  const {bass,mid,treble,level} = a;
  const N = 120;
  const R = Math.min(w,h)*0.32 + offsetMagnitude()*0.1;
  ctx.save();
  ctx.translate(cx+offset.x, cy+offset.y);
  for(let i=0;i<N;i++){
    const ang = i/N*Math.PI*2 + t*0.1;
    const v = Math.sin(i*0.08 + t*2)*0.5+0.5;
    const len = R*(0.4 + 0.6*(v*0.6 + bass*0.6 + mid*0.2));
    ctx.rotate( (Math.PI*2)/N );
    ctx.fillStyle = hsv((i/N*360 + t*40)%360,1,1);
    ctx.fillRect(R, 0, len*0.2, 2);
  }
  ctx.restore();
});

// 2. Flow field particles
const flowParticles = Array.from({length: 800}, ()=>({x:Math.random(), y:Math.random(), s: Math.random()*1+0.5}));
visuals.push(function flowField(t,a){
  const {level} = a;
  ctx.globalCompositeOperation = 'lighter';
  for(const p of flowParticles){
    const x = p.x*w, y = p.y*h;
    const ang = noise2D(p.x*2 + t*0.05, p.y*2) * Math.PI*2 + level*3;
    p.x += Math.cos(ang)*0.001*(1+p.s);
    p.y += Math.sin(ang)*0.001*(1+p.s);
    if(p.x<0) p.x+=1; if(p.x>1) p.x-=1;
    if(p.y<0) p.y+=1; if(p.y>1) p.y-=1;
    const hue = ( (p.x + p.y + t*0.02) * 360 )%360;
    ctx.fillStyle = hsv(hue,1,1);
    ctx.fillRect(x+offset.x*0.2, y+offset.y*0.2, 1, 1);
  }
  ctx.globalCompositeOperation = 'source-over';
});

// 3. Bubble spectrum
visuals.push(function bubbles(t,a){
  const {bass,mid,treble} = a;
  const N = 64;
  for(let i=0;i<N;i++){
    const r = (i/N);
    const hue = (r*360 + t*60)%360;
    const size = (0.5 + Math.sin(t*2+r*12)*0.5)*20 + bass*30 + treble*10;
    const x = (r*w + offset.x*0.4) % w;
    const y = (cy + Math.sin(r*8 + t*1.5)*h*0.3 + offset.y*0.4);
    ctx.beginPath();
    ctx.fillStyle = hsv(hue,1,1);
    ctx.globalAlpha = 0.6;
    ctx.arc(x,y,size,0,Math.PI*2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
});

// 4. Aurora curtains
visuals.push(function aurora(t,a){
  const {mid,treble} = a;
  ctx.save();
  const bands = 6;
  for(let b=0;b<bands;b++){
    const y0 = (h/(bands+1))*(b+1) + Math.sin(t*0.6 + b)*40 + offset.y*0.4;
    ctx.beginPath();
    ctx.moveTo(-10, y0);
    for(let x=0;x<=w+10;x+=12){
      const n = noise2D(x*0.004 + b*0.2 + t*0.05, b*2 + t*0.02);
      const y = y0 + (n-0.5)*120*(0.4+mid*0.8) + Math.sin(x*0.02 + t + b)*12*(0.5+treble);
      ctx.lineTo(x, y);
    }
    ctx.lineTo(w+10, h+10); ctx.lineTo(-10, h+10);
    const hue = (b*60 + t*30)%360;
    ctx.fillStyle = `rgba(${hexToRgb(hsv(hue,1,1)).join(",")},0.18)`;
    ctx.fill();
  }
  ctx.restore();
});

// 5. Kaleido rings
visuals.push(function kaleido(t,a){
  const N = 8;
  const R = Math.min(w,h)*0.18;
  ctx.save();
  ctx.translate(cx+offset.x*0.6, cy+offset.y*0.6);
  for(let i=0;i<220;i++){
    const ang = (i/220)*Math.PI*2 + t*0.06;
    const rad = R + Math.sin(i*0.2 + t*3)*30;
    const x = Math.cos(ang)*rad, y = Math.sin(ang)*rad;
    ctx.fillStyle = hsv((i + t*40)%360,1,1);
    ctx.fillRect(cx*0.0005 + x, y, 2, 2);
  }
  ctx.restore();
});

// 6. Spiral galaxy
visuals.push(function galaxy(t,a){
  const {bass,treble}=a;
  const arms = 5;
  const stars = 1200;
  ctx.save();
  ctx.translate(cx+offset.x*0.5, cy+offset.y*0.5);
  for(let i=0;i<stars;i++){
    const r = Math.random()*Math.min(cx,cy);
    const theta = r*0.06 + (i%arms)*(Math.PI*2/arms) + t*0.02*(1+treble);
    const x = Math.cos(theta)*r, y = Math.sin(theta)*r;
    ctx.fillStyle = hsv((i*0.2 + t*30 + r*0.1)%360,1,1);
    ctx.globalAlpha = 0.8*(0.2 + bass*0.8);
    ctx.fillRect(cx*0.0005 + x, y, 1, 1);
  }
  ctx.globalAlpha=1; ctx.restore();
});

// 7. Concentric pulse rings
visuals.push(function rings(t,a){
  const {level,bass}=a;
  const maxR = Math.hypot(w,h)*0.6;
  for(let r=0;r<maxR; r+=18){
    const k = (r/maxR);
    const hue = (k*360 + t*90)%360;
    ctx.lineWidth = 12*(0.2+level);
    ctx.strokeStyle = hsv(hue,1,1);
    ctx.beginPath();
    ctx.arc(cx+offset.x*0.7, cy+offset.y*0.7, r + Math.sin(k*12 + t*3)*10*(1+bass), 0, Math.PI*2);
    ctx.stroke();
  }
});

// 8. Spectrogram scroll
let specX = 0;
visuals.push(function spectrogram(t,a){
  const {mid,treble} = a;
  if(!analyser){ clear(); return; }
  analyser.getByteFrequencyData(dataFreq);
  const barH = h / dataFreq.length;
  specX = (specX + 1) % w;
  for(let i=0;i<dataFreq.length;i++){
    const v = dataFreq[i]/255;
    const hue = ((i/dataFreq.length)*360 + specX + t*20)%360;
    ctx.fillStyle = hsv(hue,1,1);
    ctx.globalAlpha = 0.6*(0.4+v*0.6);
    ctx.fillRect(specX, h - i*barH, 2, barH+1);
  }
  ctx.globalAlpha=1;
  // parallax overlay
  ctx.globalAlpha = 0.06*(0.5+treble);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0,0,w,h);
  ctx.globalAlpha = 1;
});

// 9. Triangles burst
visuals.push(function triangles(t,a){
  const {level} = a;
  const N = 160;
  for(let i=0;i<N;i++){
    const ang = (i/N)*Math.PI*2 + t*0.8;
    const r = (Math.sin(i*0.5+t*1.7)+1)*0.5 * Math.min(cx,cy)*0.8 * (0.4 + level);
    const x = cx + Math.cos(ang)*r + offset.x*0.5;
    const y = cy + Math.sin(ang)*r + offset.y*0.5;
    const hue = (i*3 + t*60)%360;
    ctx.fillStyle = hsv(hue,1,1);
    ctx.beginPath();
    ctx.moveTo(x,y);
    ctx.lineTo(x+8,y+2);
    ctx.lineTo(x+2,y+10);
    ctx.closePath();
    ctx.fill();
  }
});

// 10. Neon orbs
const orbs = Array.from({length: 120}, ()=>({x:Math.random(), y:Math.random(), r: Math.random()*14+6, vx:0, vy:0}));
visuals.push(function neonOrbs(t,a){
  const {bass,level} = a;
  for(const o of orbs){
    const nx = noise2D(o.x*1.5 + t*0.05, o.y*1.5) - 0.5;
    const ny = noise2D(o.x*1.5, o.y*1.5 + t*0.05) - 0.5;
    o.vx = (o.vx + nx*0.02 + offset.x*0.00002) * 0.98;
    o.vy = (o.vy + ny*0.02 + offset.y*0.00002) * 0.98;
    o.x = (o.x + o.vx + 1) % 1;
    o.y = (o.y + o.vy + 1) % 1;
    const x = o.x*w, y = o.y*h;
    const hue = ((o.x+o.y+t*0.05)*360)%360;
    const r = o.r*(0.8 + level*1.2 + bass*0.6);
    ctx.beginPath();
    ctx.fillStyle = `rgba(${hexToRgb(hsv(hue,1,1)).join(",")},0.6)`;
    ctx.arc(x+offset.x*0.2, y+offset.y*0.2, r, 0, Math.PI*2);
    ctx.fill();
  }
});

// 11. Lissajous ribbons
visuals.push(function ribbons(t,a){
  const {mid,treble} = a;
  const layers = 6;
  for(let L=0; L<layers; L++){
    ctx.beginPath();
    for(let i=0;i<600;i++){
      const u = i/600;
      const x = cx + Math.sin(u*6 + L + t*0.8)*cx*0.8 + offset.x*0.6;
      const y = cy + Math.sin(u*4 + L*0.3 + t*0.9)*cy*0.6 + offset.y*0.6;
      if(i===0) ctx.moveTo(x,y); else ctx.lineTo(x,y);
    }
    ctx.lineWidth = 2 + treble*3;
    ctx.strokeStyle = hsv((L*50 + t*40)%360,1,1);
    ctx.globalAlpha = 0.7*(0.4+mid*0.6);
    ctx.stroke();
  }
  ctx.globalAlpha=1;
});

// 12. Equalizer circle
visuals.push(function eqCircle(t,a){
  if(!analyser){ return; }
  analyser.getByteFrequencyData(dataFreq);
  const N = 120;
  const R = Math.min(w,h)*0.28;
  ctx.save();
  ctx.translate(cx+offset.x*0.4, cy+offset.y*0.4);
  for(let i=0;i<N;i++){
    const f = dataFreq[Math.floor(i/dataFreq.length*dataFreq.length)]/255;
    const ang = (i/N)*Math.PI*2;
    const len = R*(0.3 + f*0.9);
    ctx.strokeStyle = hsv((i/N*360 + t*60)%360,1,1);
    ctx.beginPath();
    ctx.moveTo(Math.cos(ang)*R, Math.sin(ang)*R);
    ctx.lineTo(Math.cos(ang)*(R+len), Math.sin(ang)*(R+len));
    ctx.stroke();
  }
  ctx.restore();
});

// 13. Mosaic blocks
visuals.push(function mosaic(t,a){
  const {level}=a;
  const s = Math.max(8, Math.floor(Math.min(w,h)/Math.max(24, 54 - level*30)));
  for(let y=0;y<h;y+=s){
    for(let x=0;x<w;x+=s){
      const u = x/w, v = y/h;
      const hue = ((u+v+Math.sin((u+v+performance.now()/1000)*2))*180 + performance.now()/40)%360;
      ctx.fillStyle = hsv(hue,1,1);
      ctx.fillRect(x+offset.x*0.1, y+offset.y*0.1, s, s);
    }
  }
});

// 14. Vortex
visuals.push(function vortex(t,a){
  const {bass,mid}=a;
  const layers = 18;
  for(let i=0;i<layers;i++){
    const r = (i/layers)*Math.min(cx,cy)*1.2;
    const a0 = t*0.6 + i*0.3;
    const hue = (i*20 + t*60)%360;
    ctx.strokeStyle = hsv(hue,1,1);
    ctx.lineWidth = 10*(0.2 + bass*0.8);
    ctx.beginPath();
    for(let th=0; th<Math.PI*2; th+=0.2){
      const rr = r + Math.sin(th*3 + a0)*20*(0.2+mid);
      ctx.lineTo(cx+offset.x*0.5 + Math.cos(th+a0)*rr, cy+offset.y*0.5 + Math.sin(th+a0)*rr);
    }
    ctx.stroke();
  }
});

// 15. Bezier streams
visuals.push(function bezierStreams(t,a){
  const {treble}=a;
  const N = 20;
  for(let i=0;i<N;i++){
    ctx.beginPath();
    const x1 = Math.sin(i + t)*cx + cx + offset.x*0.3;
    const y1 = Math.cos(i*0.5 + t*1.2)*cy + cy + offset.y*0.3;
    const c1x = Math.sin(i*1.2 + t*0.6)*w;
    const c1y = Math.cos(i*0.9 + t*0.5)*h;
    const c2x = Math.sin(i*0.7 + t*0.9)*w;
    const c2y = Math.cos(i*1.1 + t*0.7)*h;
    const x2 = Math.sin(i*1.3 - t)*cx + cx;
    const y2 = Math.cos(i*0.8 - t*0.8)*cy + cy;
    ctx.moveTo(x1,y1);
    ctx.bezierCurveTo(c1x,c1y, c2x,c2y, x2,y2);
    ctx.lineWidth = 2 + treble*4;
    ctx.strokeStyle = hsv((i*24 + t*40)%360,1,1);
    ctx.globalAlpha = 0.6;
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
});

// 16. Starfield warp
const stars = Array.from({length: 700}, ()=>({x: (Math.random()-0.5), y:(Math.random()-0.5), z: Math.random()}));
visuals.push(function starfield(t,a){
  const speed = 0.008 + a.level*0.05;
  for(const s of stars){
    s.z -= speed;
    if(s.z<=0.001) s.z = 1;
    const k = 300/s.z;
    const x = cx + (s.x*k) + offset.x*0.4;
    const y = cy + (s.y*k) + offset.y*0.4;
    const hue = ((s.x+s.y+t*0.1)*360)%360;
    ctx.fillStyle = hsv(hue,1,1);
    ctx.fillRect(x,y,2,2);
  }
});

// 17. Flame bands
visuals.push(function flames(t,a){
  const {bass,mid} = a;
  const bands = 12;
  for(let i=0;i<bands;i++){
    const y = h - i*(h/bands) + Math.sin(i*0.6 + performance.now()/300)*10;
    ctx.fillStyle = hsv((i*25 + performance.now()/20)%360,1,1);
    ctx.globalAlpha = 0.35 + mid*0.4 + bass*0.2;
    ctx.fillRect(-20, y + offset.y*0.2, w+40, h);
  }
  ctx.globalAlpha = 1;
});

// 18. Bubble grid (deforms with audio)
visuals.push(function bubbleGrid(t,a){
  const {level}=a;
  const s = Math.min(w,h)/14;
  for(let i=0;i<14;i++){
    for(let j=0;j<9;j++){
      const x = i*s + s/2;
      const y = j*s + s/2;
      const r = s*0.28*(0.6 + Math.sin((i+j)*0.7 + t*2)*0.2 + level*0.9);
      ctx.beginPath();
      ctx.fillStyle = hsv(((i+j)*12 + t*60)%360,1,1);
      ctx.arc(x+offset.x*0.2, y+offset.y*0.2, r, 0, Math.PI*2);
      ctx.fill();
    }
  }
});

// 19. Noise flow ribbons
visuals.push(function noiseRibbons(t,a){
  const {treble}=a;
  for(let k=0;k<8;k++){
    ctx.beginPath();
    for(let x=0;x<=w;x+=6){
      const n = noise2D(x*0.003 + k*0.2 + t*0.05, k*2 + t*0.02);
      const y = cy + (n-0.5)*h*0.7 + Math.sin(x*0.02 + k + t)*10 + offset.y*0.5;
      if(x===0) ctx.moveTo(x+offset.x*0.5, y); else ctx.lineTo(x+offset.x*0.5, y);
    }
    ctx.lineWidth = 2 + treble*3;
    ctx.strokeStyle = hsv((k*45 + t*50)%360,1,1);
    ctx.stroke();
  }
});

// 20. Confetti pulses
visuals.push(function confetti(t,a){
  const {bass,level}=a;
  for(let i=0;i<200;i++){
    const ang = Math.random()*Math.PI*2;
    const r = Math.random()*Math.min(cx,cy) * (0.5 + level);
    const x = cx + Math.cos(ang)*(r) + offset.x*0.4;
    const y = cy + Math.sin(ang)*(r) + offset.y*0.4;
    ctx.fillStyle = hsv((Math.random()*360 + bass*120 + t*40)%360,1,1);
    ctx.fillRect(x,y,3,3);
  }
});

// 21. Wave curtains
visuals.push(function waveCurtains(t,a){
  const {mid}=a;
  const cols = 10;
  for(let c=0;c<cols;c++){
    ctx.beginPath();
    for(let y=0;y<=h;y+=8){
      const x = (w/(cols+1))*(c+1) + Math.sin(y*0.02 + c + t)*30*(0.3+mid) + offset.x*0.3;
      if(y===0) ctx.moveTo(x, y+offset.y*0.3); else ctx.lineTo(x, y+offset.y*0.3);
    }
    ctx.lineWidth = 10;
    ctx.strokeStyle = hsv((c*36 + t*60)%360,1,1);
    ctx.stroke();
  }
});

// 22. Hex cells
visuals.push(function hexCells(t,a){
  const {treble}=a;
  const s = 22;
  const r = s/Math.sqrt(3);
  for(let y=-r; y<h+r; y+=1.5*r){
    for(let x=-s; x<w+s; x+=s){
      const xx = x + ((Math.round(y/r)%2)? s/2 : 0);
      const hue = ((xx + y + t*30)%360 + 360)%360;
      ctx.fillStyle = hsv(hue,1,1);
      ctx.globalAlpha = 0.55 + treble*0.35;
      ctx.beginPath();
      hexPath(xx+offset.x*0.2, y+offset.y*0.2, r);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }
});

// 23. Pulse beam
visuals.push(function pulseBeam(t,a){
  const {bass,mid,treble}=a;
  const lines = 20;
  for(let i=0;i<lines;i++){
    const y = (i/(lines-1))*h;
    const amp = 40 + bass*120 + mid*60 + treble*30;
    ctx.beginPath();
    for(let x=0;x<w;x+=8){
      const v = Math.sin((x*0.03) + t*4 + i) * amp + offset.y*0.4;
      const px = x + offset.x*0.4, py = y + v*0.2;
      if(x===0) ctx.moveTo(px,py); else ctx.lineTo(px,py);
    }
    ctx.lineWidth = 3;
    ctx.strokeStyle = hsv((i*18 + t*60)%360,1,1);
    ctx.stroke();
  }
});

// 24. Rainbow tunnel
visuals.push(function tunnel(t,a){
  const {level}=a;
  const rings = 40;
  for(let i=0;i<rings;i++){
    const k = i/rings;
    const r = (1-k)*(Math.max(w,h))*(0.7 + level*0.6);
    ctx.lineWidth = 10;
    ctx.strokeStyle = hsv((k*360 + t*90)%360,1,1);
    ctx.beginPath();
    ctx.arc(cx+offset.x*0.8, cy+offset.y*0.8, r, 0, Math.PI*2);
    ctx.stroke();
  }
});

// Noise utilities (value noise)
function noise2D(x,y){
  // simple 2D hash + bilinear
  const iX = Math.floor(x), iY = Math.floor(y);
  const fX = x - iX, fY = y - iY;
  const v00 = hash(iX, iY);
  const v10 = hash(iX+1, iY);
  const v01 = hash(iX, iY+1);
  const v11 = hash(iX+1, iY+1);
  const i1 = lerp(v00, v10, smooth(fX));
  const i2 = lerp(v01, v11, smooth(fX));
  return lerp(i1, i2, smooth(fY));
}
function hash(x,y){ 
  return frac(Math.sin((x*127.1 + y*311.7))*43758.5453);
}
function frac(v){ return v - Math.floor(v); }
function lerp(a,b,t){ return a + (b-a)*t; }
function smooth(t){ return t*t*(3-2*t); }

function hexToRgb(rgbStr){
  // rgb(r,g,b) -> [r,g,b]
  const m = rgbStr.match(/rgb\((\d+),(\d+),(\d+)\)/);
  if(m) return [parseInt(m[1]),parseInt(m[2]),parseInt(m[3])];
  return [255,255,255];
}
function offsetMagnitude(){ return Math.hypot(offset.x, offset.y); }
function hexPath(x,y,r){
  ctx.moveTo(x + r, y);
  for(let i=1;i<6;i++){
    const a = Math.PI/3*i;
    ctx.lineTo(x + r*Math.cos(a), y + r*Math.sin(a));
  }
  ctx.closePath();
}

// Render loop
let last=performance.now(), fps=0, fpsAcc=0, fpsCount=0;
const fpsChip = document.getElementById('fpsChip');

function frame(now){
  const dt = (now - last)/1000; last = now;
  fpsAcc += dt; fpsCount++;
  if(fpsAcc>0.5){ fps = Math.round(fpsCount/fpsAcc); fpsAcc=0; fpsCount=0; fpsChip.textContent = fps + ' FPS'; }

  // trailing clear
  ctx.fillStyle = 'rgba(0,0,0,0.2)';
  ctx.fillRect(0,0,w,h);

  stepPhysics();

  const t = now/1000;
  const a = sampleAudio();
  // draw selected mode
  visuals[mode](t,a);

  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Wake audio on first interaction for iOS
addEventListener('touchstart', ()=>{ if(audioCtx && audioCtx.state==='suspended') audioCtx.resume(); }, {passive:true});

// Improve user experience: show sheet at first run
if(!localStorage.getItem('rb_seen')){
  sheet.hidden = false;
  localStorage.setItem('rb_seen','1');
}

// Prevent screen dim (best effort)
document.addEventListener('visibilitychange', ()=>{ if (!document.hidden && audioCtx && audioCtx.state==='suspended') audioCtx.resume(); });

// Fullscreen sizing fix for iOS Safari toolbars
const fixVH = ()=>{
  document.documentElement.style.setProperty('--vh', `${window.innerHeight*0.01}px`);
};
addEventListener('resize', fixVH, {passive:true}); fixVH();
