"""Loopback-only web app. Selected media stay under .local/jobs and never leave Mac."""
from pathlib import Path
import os,shutil,time,uuid,threading,concurrent.futures
from fastapi import FastAPI,UploadFile,File,HTTPException,Request
from fastapi.responses import FileResponse,JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware
import local_engine as engine
ROOT=Path(__file__).resolve().parent; JOBS=ROOT/'.local/jobs';JOBS.mkdir(parents=True,exist_ok=True)
app=FastAPI(docs_url=None,redoc_url=None,openapi_url=None)
app.add_middleware(TrustedHostMiddleware,allowed_hosts=['127.0.0.1','localhost'])
jobs={};pool=concurrent.futures.ThreadPoolExecutor(max_workers=1);gate=threading.Lock()
# Remove only this app's own expired job directories, never other files.
for p in JOBS.iterdir():
    if p.is_dir() and len(p.name)==32 and all(c in '0123456789abcdef' for c in p.name) and time.time()-p.stat().st_mtime>86400:shutil.rmtree(p)
@app.middleware('http')
async def local_only(request:Request,call_next):
    if request.url.path.startswith('/api/') and request.method not in ('GET','HEAD'):
        if request.headers.get('x-pet-recast')!='local':return JSONResponse({'detail':'仅接受本机页面的操作。'},403)
        origin=request.headers.get('origin')
        if origin and origin!=f'{request.url.scheme}://{request.headers.get("host")}':return JSONResponse({'detail':'不允许跨站访问本机素材。'},403)
    response=await call_next(request);response.headers['Cache-Control']='no-store';response.headers['X-Content-Type-Options']='nosniff';return response

def getjob(id):
    if id not in jobs:raise HTTPException(404,'任务不存在或服务已重启，请重新选择素材。')
    return jobs[id]

def public(job):return {k:v for k,v in job.items() if k not in ('dir','cancel')}
def work(job,fn):
    try:
        fn(job)
        if job.get('cancel'):job.update(status='cancelled',message='已取消；可以清空并重新选择素材。')
    except Exception as e:job.update(status='error',message=str(e) if isinstance(e,ValueError) else '本机处理失败，请检查素材或查看本机终端日志。');print(type(e).__name__,str(e),flush=True)
    finally:gate.release()
@app.get('/api/health')
def health():return {'local':True,'model_ready':engine.MODEL.exists(),'engine':'U2Net CPU + optical flow + local inpaint','generative':False}
@app.post('/api/jobs')
async def create(source:UploadFile=File(...),reference:UploadFile=File(...)):
    if not engine.MODEL.exists():raise HTTPException(503,'本地模型未安装，请运行 ./start-local.command。')
    if not gate.acquire(blocking=False):raise HTTPException(409,'本机正在处理一个任务，请等待或取消。')
    id=uuid.uuid4().hex;directory=JOBS/id;directory.mkdir()
    try:
        for name,upload in [('source',source),('reference',reference)]:
            size=0
            with (directory/name).open('wb') as f:
                while chunk:=await upload.read(1024*1024):
                    size+=len(chunk)
                    if size>50*1024*1024:raise HTTPException(413,'每个素材不能超过 50 MB。')
                    f.write(chunk)
            await upload.close()
            if not size:raise HTTPException(400,'文件为空。')
        job={'id':id,'dir':directory,'status':'analyzing','progress':0,'message':'模型正在本机加载，首次运行稍慢…','cancel':False};jobs[id]=job;pool.submit(work,job,engine.analyze);return public(job)
    except BaseException:
        shutil.rmtree(directory,ignore_errors=True);gate.release();raise
@app.get('/api/jobs/{id}')
def status(id:str):return public(getjob(id))
@app.post('/api/jobs/{id}/render')
def render(id:str):
    job=getjob(id)
    if job['status']!='review':raise HTTPException(409,'请先完成分割预览。')
    if not gate.acquire(blocking=False):raise HTTPException(409,'本机正在处理其他任务。')
    job.update(status='rendering',progress=0,message='正在本机逐帧处理…');pool.submit(work,job,engine.render);return public(job)
@app.post('/api/jobs/{id}/cancel')
def cancel(id:str):
    job=getjob(id);job['cancel']=True
    if job['status']=='review':job.update(status='cancelled',message='已取消。')
    return {'cancel_requested':True}
@app.delete('/api/jobs/{id}')
def delete(id:str):
    job=getjob(id)
    if job['status'] in ('analyzing','rendering'):raise HTTPException(409,'请先取消并等待本机处理停止。')
    shutil.rmtree(job['dir']);del jobs[id];return {'deleted':True}
@app.get('/api/jobs/{id}/files/{name}')
def media(id:str,name:str):
    job=getjob(id)
    if name not in ('mask.png','cutout.png','preview.png','original.png','result.mp4','source'):raise HTTPException(404)
    path=job['dir']/name
    if not path.exists():raise HTTPException(404)
    return FileResponse(path,filename='pet-recast-local.mp4' if name=='result.mp4' else None)
app.mount('/',StaticFiles(directory=ROOT/'dist',html=True),name='web')
if __name__=='__main__':
    import uvicorn
    print('本地宠物分割替换：http://127.0.0.1:8765 · 素材不离开本机',flush=True)
    uvicorn.run(app,host='127.0.0.1',port=8765,log_level='warning')
