const $ = id => document.getElementById(id);
let ws = null, pc = null, roomId = null, displayStream = null, offerStarted = false;
let activePinHash = null, reconnectTimer = null, reconnectDelay = 1000, manuallyStopped = true;
const rtcConfig = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] };
function status(value){$("state").textContent=value;}
function say(value){$("message").textContent=value;}
function send(value){if(ws?.readyState===WebSocket.OPEN)ws.send(JSON.stringify(value));}
function hashPin(pin){return crypto.subtle.digest("SHA-256",new TextEncoder().encode(pin)).then(buf=>[...new Uint8Array(buf)].map(x=>x.toString(16).padStart(2,"0")).join(""));}
async function loadScreens(){
  const screens=await window.pcstream.listScreens(); const select=$("screen"); select.innerHTML="";
  for(const s of screens){const opt=document.createElement("option");opt.value=s.id;opt.textContent=s.name;select.append(opt);}
  if(!screens.length)say("No display was found. Check Windows display settings.");
}
function clearReconnect(){if(reconnectTimer){clearTimeout(reconnectTimer);reconnectTimer=null;}}
function scheduleReconnect(){
  if(manuallyStopped || reconnectTimer) return;
  const delay=reconnectDelay;
  reconnectDelay=Math.min(15000,reconnectDelay*2);
  status("Reconnecting");
  say("The signaling connection was interrupted. Screen capture and your host settings are being kept; reconnecting automatically…");
  reconnectTimer=setTimeout(()=>{reconnectTimer=null;connectSignaling();},delay);
}
async function ensureCapture(){
  if(displayStream && displayStream.getVideoTracks().some(t=>t.readyState==="live")) return;
  const sourceId=$("screen").value;
  if(!sourceId) throw new Error("Choose a screen first.");
  displayStream=await navigator.mediaDevices.getUserMedia({audio:false,video:{mandatory:{chromeMediaSource:"desktop",chromeMediaSourceId:sourceId,maxWidth:1920,maxHeight:1080,maxFrameRate:60}}});
  for(const track of displayStream.getTracks()){
    track.addEventListener("ended",()=>{
      if(!manuallyStopped){status("Capture interrupted");say("Windows ended screen capture. Your host session is still open; press Stop before starting a new session.");}
    });
  }
}
function createPeerConnection(){
  try { pc?.close(); } catch {}
  pc = new RTCPeerConnection(rtcConfig);
  displayStream.getTracks().forEach(track=>{
    try { track.contentHint = "motion"; } catch {}
    const sender = pc.addTrack(track,displayStream);
    try {
      const params = sender.getParameters();
      if (params.encodings?.length) {
        params.encodings[0].maxFramerate = 60;
        params.encodings[0].maxBitrate = 12000000;
        sender.setParameters(params).catch(err=>console.warn("Could not apply stream quality hints:",err));
      }
    } catch(err) { console.warn("Stream quality hints unavailable:",err); }
  });
  pc.onicecandidate=e=>{if(e.candidate)send({type:"candidate",candidate:e.candidate});};
  pc.onconnectionstatechange=()=>{
    if(!pc)return;
    if(pc.connectionState==="connected") status("Viewer connected");
    else if(["disconnected","failed","closed"].includes(pc.connectionState)){
      window.pcstream.releaseInputs();
      say("Viewer disconnected. Screen capture, room code, PIN, and remote-control permission are being kept.");
    }
  };
  const channel=pc.createDataChannel("pcstream-control");
  channel.onclose=()=>window.pcstream.releaseInputs();
  channel.onerror=()=>window.pcstream.releaseInputs();
  channel.onmessage=e=>{
    try{
      const input=JSON.parse(e.data);
      if($("allowInput").checked && ["key","pointer","button","wheel"].includes(input.type)){
        window.pcstream.sendInput(input);
      }
    }catch(err){console.warn("Ignored invalid control message",err);}
  };
}
async function makeOffer(){
  if(offerStarted||!pc||!displayStream)return;
  offerStarted=true;
  try{
    const offer=await pc.createOffer();await pc.setLocalDescription(offer);
    send({type:"offer",description:pc.localDescription});
    status("Waiting for video connection");say("A viewer joined. Negotiating the video stream…");
  }catch(err){say("Could not start the video connection: "+err.message);status("Connection error");offerStarted=false;}
}
async function handleSignalMessage(m){
  if(m.type==="error"){
    say(m.message);status("Signaling error");
    // A server restart or lost connection is recoverable. Do not clear the active host session.
    try{ws?.close();}catch{}
    return;
  }
  if(m.type==="host-ready"){
    reconnectDelay=1000;
    try{
      await ensureCapture();
      if(!pc || pc.connectionState==="closed") createPeerConnection();
      status("Waiting for viewer");
      say("Host is ready. Screen capture and host settings will stay active until you press Stop.");
      $("allowInput").disabled=false;
      $("stop").disabled=false;
    }catch(err){say("Could not capture the screen: "+err.message);status("Capture error");}
  }else if(m.type==="viewer-connected"){
    if(!displayStream || !displayStream.getVideoTracks().some(t=>t.readyState==="live")) return;
    if(!pc || pc.connectionState==="closed") createPeerConnection();
    await makeOffer();
  }else if(m.type==="answer"&&pc){
    try{await pc.setRemoteDescription(m.description);}catch(err){console.warn("Could not apply viewer answer:",err);}
  }else if(m.type==="candidate"&&pc){
    try{await pc.addIceCandidate(m.candidate);}catch(err){console.warn("Could not add ICE candidate:",err);}
  }else if(m.type==="viewer-disconnected"){
    window.pcstream.releaseInputs();
    offerStarted=false;
    try{pc?.close();}catch{}
    pc=null;
    status("Waiting for viewer");
    say("Viewer disconnected. Screen capture, room code, PIN, and remote-control permission are unchanged. Waiting for another connection…");
  }
}
function connectSignaling(){
  if(manuallyStopped || !roomId || !activePinHash) return;
  const serverUrl=$("server").value.trim().replace(/\/$/,"");
  const wsUrl=serverUrl.replace(/^https:/i,"wss:")+"/signal";
  const socket=new WebSocket(wsUrl);
  ws=socket;
  socket.onopen=()=>{if(ws===socket)socket.send(JSON.stringify({type:"host-register",roomId,pinHash:activePinHash}));};
  socket.onmessage=async ev=>{
    if(ws!==socket || manuallyStopped) return;
    try{await handleSignalMessage(JSON.parse(ev.data));}
    catch(err){console.warn("Signaling message error:",err);}
  };
  socket.onerror=()=>{if(ws===socket){status("Reconnecting");say("Signaling server is unavailable. Your screen capture and host settings are being kept while the host retries.");}};
  socket.onclose=()=>{
    if(ws!==socket || manuallyStopped) return;
    ws=null;
    try{pc?.close();}catch{}
    pc=null;offerStarted=false;
    // Intentionally keep displayStream alive and preserve the input permission checkbox.
    scheduleReconnect();
  };
}
async function stop(){
  manuallyStopped=true;
  clearReconnect();
  const oldSocket=ws;ws=null;
  try{oldSocket?.close();}catch{}
  try{pc?.close();}catch{}
  pc=null;
  displayStream?.getTracks().forEach(t=>t.stop());
  displayStream=null;roomId=null;activePinHash=null;offerStarted=false;reconnectDelay=1000;
  window.pcstream.setInputEnabled(false);
  $("allowInput").checked=false;$("allowInput").disabled=true;
  status("Not streaming");say("Hosting stopped. Start host whenever you want to create a new session.");
  $("room").textContent="—";$("pin").textContent="—";$("start").disabled=false;$("stop").disabled=true;
}
async function start(){
  const serverUrl=$("server").value.trim().replace(/\/$/,"");
  if(!/^https:\/\//i.test(serverUrl)){say("Use your Render HTTPS service URL.");return;}
  if(!$("screen").value){say("Choose a screen first.");return;}
  $("start").disabled=true;status("Starting");say("Creating a secure session…");
  manuallyStopped=false;
  try{roomId=await window.pcstream.getStableRoomId();}
  catch(err){say("Could not load your saved room code: "+err.message);status("Error");manuallyStopped=true;$("start").disabled=false;return;}
  let pinNumber;
  const pinRange=900000;
  const pinLimit=Math.floor(0x100000000/pinRange)*pinRange;
  const randomValues=new Uint32Array(1);
  do{crypto.getRandomValues(randomValues);pinNumber=randomValues[0];}while(pinNumber>=pinLimit);
  const pin=String(100000+(pinNumber%pinRange));
  activePinHash=await hashPin(pin);
  $("room").textContent=roomId;$("pin").textContent=pin;
  $("stop").disabled=false;
  connectSignaling();
}
$("refresh").addEventListener("click",loadScreens);
$("start").addEventListener("click",start);
$("stop").addEventListener("click",stop);
$("allowInput").addEventListener("change",()=>{
  window.pcstream.setInputEnabled($("allowInput").checked);
  say($("allowInput").checked?"Remote keyboard and mouse are enabled for the paired viewer.":"Remote keyboard and mouse are disabled.");
});
loadScreens().catch(e=>say("Screen listing failed: "+e.message));
