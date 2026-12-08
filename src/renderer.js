const $ = id => document.getElementById(id);
let ws = null, pc = null, roomId = null;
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
  try{ws?.close();}catch{} try{pc?.close();}catch{}
  ws=null;pc=null;roomId=null;status("Not streaming");
  $("room").textContent="—";$("pin").textContent="—";$("start").disabled=false;$("stop").disabled=true;
}
async function start(){
  const serverUrl=$("server").value.trim().replace(/\/$/,"");
  if(!/^https:\/\//i.test(serverUrl)){say("Use your Render HTTPS service URL.");return;}
  if(!$("screen").value){say("Choose a screen first.");return;}
  $("start").disabled=true;status("Starting");say("Creating a secure session…");
  roomId=crypto.randomUUID();const pin=String(Math.floor(100000+Math.random()*900000));
  $("room").textContent=roomId;$("pin").textContent=pin;
  const wsUrl=serverUrl.replace(/^https:/i,"wss:")+"/signal";
  ws=new WebSocket(wsUrl);
  ws.onopen=async()=>{
    send({type:"host-register",roomId,pinHash:await hashPin(pin)});
  };
  ws.onmessage=async ev=>{
    const m=JSON.parse(ev.data);
    if(m.type==="error"){say(m.message);status("Error");await stop();return;}
    if(m.type==="host-ready"){
      try{
        const sourceId=$("screen").value;
        const stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{mandatory:{chromeMediaSource:"desktop",chromeMediaSourceId:sourceId,maxWidth:1920,maxHeight:1080,maxFrameRate:30}}});
        pc=new RTCPeerConnection(rtcConfig);
        stream.getTracks().forEach(track=>pc.addTrack(track,stream));
        pc.onicecandidate=e=>{if(e.candidate)send({type:"candidate",candidate:e.candidate});};
        pc.onconnectionstatechange=()=>{status(pc.connectionState==="connected"?"Viewer connected":pc.connectionState);};
        const channel=pc.createDataChannel("pcstream-control");
        channel.onmessage=e=>{try{const input=JSON.parse(e.data); if(["key","pointer","button"].includes(input.type)) console.info("Control input received; injection is disabled in this build.");}catch{}};
        const offer=await pc.createOffer();await pc.setLocalDescription(offer);
        send({type:"offer",description:pc.localDescription});
        status("Waiting for viewer");say("Host is ready. Open the browser client, enter the room code and PIN, and connect.");
        $("stop").disabled=false;
      }catch(err){say("Could not capture the screen: "+err.message);await stop();}
    }else if(m.type==="viewer-connected"){say("A viewer has paired. Negotiating the video stream…");}
    else if(m.type==="answer"&&pc){await pc.setRemoteDescription(m.description);}
    else if(m.type==="candidate"&&pc){try{await pc.addIceCandidate(m.candidate);}catch(err){console.warn(err);}}
    else if(m.type==="viewer-disconnected"){say("Viewer disconnected. Your temporary room remains available.");}
  };
  ws.onerror=()=>{say("Could not reach the signaling server. Check the URL and Render deployment.");status("Connection error");};
  ws.onclose=()=>{if(pc){pc.close();pc=null;}status("Disconnected");};
}
$("refresh").addEventListener("click",loadScreens);
$("start").addEventListener("click",start);
$("stop").addEventListener("click",stop);
loadScreens().catch(e=>say("Screen listing failed: "+e.message));
