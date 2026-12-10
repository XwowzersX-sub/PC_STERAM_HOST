const $ = id => document.getElementById(id);
let ws = null, pc = null, roomId = null, displayStream = null, offerStarted = false;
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
async function stop(){
  window.pcstream.setInputEnabled(false);
  $("allowInput").checked=false;$("allowInput").disabled=true;
  try{ws?.close();}catch{} try{pc?.close();}catch{}
  displayStream?.getTracks().forEach(t=>t.stop());
  ws=null;pc=null;displayStream=null;roomId=null;offerStarted=false;status("Not streaming");
  $("room").textContent="—";$("pin").textContent="—";$("start").disabled=false;$("stop").disabled=true;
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
    status(pc.connectionState==="connected"?"Viewer connected":pc.connectionState);
    if(["disconnected","failed","closed"].includes(pc.connectionState)){
      // Keep the host's permission choice for the next viewer connection.
      // No remote input can arrive while the data channel is disconnected.
      say("Viewer disconnected. Remote-control permission is still enabled for the next connection.");
    }
  };
  const channel=pc.createDataChannel("pcstream-control");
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
  }catch(err){say("Could not start the video connection: "+err.message);status("Error");}
}
async function start(){
  const serverUrl=$("server").value.trim().replace(/\/$/,"");
  if(!/^https:\/\//i.test(serverUrl)){say("Use your Render HTTPS service URL.");return;}
  if(!$("screen").value){say("Choose a screen first.");return;}
  $("start").disabled=true;status("Starting");say("Creating a secure session…");
  try {
    roomId=await window.pcstream.getStableRoomId();
  } catch(err) {
    say("Could not load your saved room code: "+err.message);status("Error");$("start").disabled=false;return;
  }
  let pinNumber;
  const pinRange = 900000;
  const pinLimit = Math.floor(0x100000000 / pinRange) * pinRange;
  const randomValues = new Uint32Array(1);
  do { crypto.getRandomValues(randomValues); pinNumber = randomValues[0]; } while (pinNumber >= pinLimit);
  const pin = String(100000 + (pinNumber % pinRange));
  $("room").textContent=roomId;$("pin").textContent=pin;
  const wsUrl=serverUrl.replace(/^https:/i,"wss:")+"/signal";
  ws=new WebSocket(wsUrl);
  ws.onopen=async()=>send({type:"host-register",roomId,pinHash:await hashPin(pin)});
  ws.onmessage=async ev=>{
    const m=JSON.parse(ev.data);
    if(m.type==="error"){say(m.message);status("Error");await stop();return;}
    if(m.type==="host-ready"){
      try{
        const sourceId=$("screen").value;
        displayStream=await navigator.mediaDevices.getUserMedia({audio:false,video:{mandatory:{chromeMediaSource:"desktop",chromeMediaSourceId:sourceId,maxWidth:1920,maxHeight:1080,maxFrameRate:60}}});
        createPeerConnection();
        status("Waiting for viewer");say("Host is ready. Your room code stays the same; this PIN changes every time you start hosting.");
        $("allowInput").disabled=false;
        $("stop").disabled=false;
      }catch(err){say("Could not capture the screen: "+err.message);await stop();}
    }else if(m.type==="viewer-connected"){
      if(!pc) createPeerConnection();
      await makeOffer();
    }
    else if(m.type==="answer"&&pc){await pc.setRemoteDescription(m.description);}
    else if(m.type==="candidate"&&pc){try{await pc.addIceCandidate(m.candidate);}catch(err){console.warn(err);}}
    else if(m.type==="viewer-disconnected"){
      offerStarted=false;
      try{pc?.close();}catch{}
      pc=null;
      say("Viewer disconnected. Remote-control permission is still enabled; waiting for the viewer to reconnect.");
    }
  };
  ws.onerror=()=>{say("Could not reach the signaling server. Check the URL and Render deployment.");status("Connection error");};
  ws.onclose=()=>{if(pc){pc.close();pc=null;}displayStream?.getTracks().forEach(t=>t.stop());window.pcstream.setInputEnabled(false);$("allowInput").checked=false;$("allowInput").disabled=true;status("Disconnected");$("start").disabled=false;$("stop").disabled=true;};
}
$("refresh").addEventListener("click",loadScreens);
$("start").addEventListener("click",start);
$("stop").addEventListener("click",stop);
$("allowInput").addEventListener("change",()=>{
  window.pcstream.setInputEnabled($("allowInput").checked);
  say($("allowInput").checked?"Remote keyboard and mouse are enabled for the paired viewer.":"Remote keyboard and mouse are disabled.");
});
loadScreens().catch(e=>say("Screen listing failed: "+e.message));
