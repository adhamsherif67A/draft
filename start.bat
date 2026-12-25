@echo off
title Draft
cd /d "%~dp0"
where py >nul 2>nul && (py -3 server.py & goto :eof)
where python >nul 2>nul && (python server.py & goto :eof)
where node >nul 2>nul && (echo Node found, serving with node... & node -e "const http=require('http'),fs=require('fs'),p=require('path');const R=p.join(__dirname,'app');http.createServer((q,s)=>{let f=p.join(R,decodeURIComponent(q.url.split('?')[0]));if(f.endsWith('/'))f+='index.html';fs.readFile(f,(e,d)=>{if(e){s.writeHead(404);return s.end('not found')}const t={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.svg':'image/svg+xml','.woff2':'font/woff2','.png':'image/png','.gz':'application/gzip','.onnx':'application/octet-stream'}[p.extname(f)]||'application/octet-stream';s.writeHead(200,{'Content-Type':t,'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp','Cross-Origin-Resource-Policy':'same-origin'});s.end(d)})}).listen(8080,()=>{console.log('Draft at http://localhost:8080/');require('child_process').exec('start http://localhost:8080/')})" & goto :eof)
echo.
echo   Python was not found on this PC.
echo   Install it once, free, from the Microsoft Store (search "Python 3"), then double-click this file again.
echo.
pause
