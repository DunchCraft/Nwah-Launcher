const {app,BrowserWindow}=require('electron');
app.on('browser-window-created',(_,w)=>w.hide());require('./main');
const fs=require('fs');
app.setPath('userData',fs.mkdtempSync(require('path').join(app.getPath('temp'),'nwah-test-')));
app.on('browser-window-created',(_,w)=>{
 w.webContents.on('console-message',(_,level,message)=>console.log(message));
 w.webContents.once('did-finish-load',async()=>{
  await new Promise(r=>setTimeout(r,900));
  const result=await w.webContents.executeJavaScript(`[document.querySelectorAll('.game-card-outer').length,document.querySelector('#collectiveName').innerText,typeof require]`);
  console.log(result);
  app.exit(result.join()==='3,NWAH LAUNCHER,undefined'?0:1);
 });
});
setTimeout(()=>app.exit(2),12000);

