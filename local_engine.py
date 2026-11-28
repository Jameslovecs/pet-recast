"""Local-only foreground replacement. No generative pose transfer, no network calls."""
from pathlib import Path
import threading, time, math, subprocess
import cv2
import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps
import imageio_ffmpeg
ROOT = Path(__file__).resolve().parent
MODEL = ROOT / '.local/models/u2net.onnx'
_session = None
_lock = threading.Lock()

def session():
    global _session
    with _lock:
        if _session is None:
            opts = ort.SessionOptions(); opts.intra_op_num_threads=3; opts.inter_op_num_threads=1
            _session = ort.InferenceSession(str(MODEL), sess_options=opts, providers=['CPUExecutionProvider'])
    return _session

def shrink(frame, longest=768):
    h,w=frame.shape[:2]; scale=min(1,longest/max(h,w))
    return cv2.resize(frame,(max(2,int(w*scale)//2*2),max(2,int(h*scale)//2*2)))

def segment(rgb):
    model=session(); resized=np.asarray(Image.fromarray(rgb).resize((320,320),Image.Resampling.LANCZOS)).astype(np.float32)
    resized/=max(float(resized.max()),1e-6)
    resized=(resized-np.array([.485,.456,.406],np.float32))/np.array([.229,.224,.225],np.float32)
    pred=model.run(None,{model.get_inputs()[0].name:resized.transpose(2,0,1)[None]})[0][0,0]
    pred=(pred-pred.min())/max(float(pred.max()-pred.min()),1e-6)
    alpha=cv2.resize(pred,(rgb.shape[1],rgb.shape[0]),interpolation=cv2.INTER_LINEAR)
    binary=(alpha>.5).astype(np.uint8)
    count,labels,stats,_=cv2.connectedComponentsWithStats(binary)
    if count<2: raise ValueError('没有识别出清晰主角。请换一张背景更简单、宠物完整可见的素材。')
    largest=1+np.argmax(stats[1:,cv2.CC_STAT_AREA]); keep=(labels==largest).astype(np.uint8)
    area=keep.mean()
    if area<.01 or area>.85: raise ValueError('宠物分割范围异常，请使用单只宠物、与背景有明显区别的素材。')
    keep=cv2.dilate(keep,np.ones((5,5),np.uint8))
    alpha=np.clip((alpha-.1)/.8,0,1)*keep
    return cv2.GaussianBlur(alpha,(3,3),.5)

def bbox(alpha):
    ys,xs=np.where(alpha>.45)
    if not len(xs): raise ValueError('宠物遮罩为空，请更换素材。')
    return int(xs.min()),int(ys.min()),int(xs.max()+1),int(ys.max()+1)

def read_ref(path):
    try:
        im=Image.open(path)
        if im.width*im.height>36_000_000: raise ValueError('图片尺寸过大。')
        im=ImageOps.exif_transpose(im).convert('RGBA')
        im.thumbnail((1024,1024)); rgba=np.asarray(im)
        rgb=rgba[:,:,:3].copy()
        alpha=rgba[:,:,3].astype(np.float32)/255
        if alpha.min()>.01: alpha=segment(rgb)
        return rgb,alpha,False
    except (OSError,Image.UnidentifiedImageError):
        cap=cv2.VideoCapture(str(path));ok,bgr=cap.read();dur=cap.get(cv2.CAP_PROP_FRAME_COUNT)/max(cap.get(cv2.CAP_PROP_FPS),1);cap.release()
        if not ok or dur<=0 or dur>30: raise ValueError('B 视频无法解码或长于 30 秒。')
        rgb=cv2.cvtColor(shrink(bgr,1024),cv2.COLOR_BGR2RGB)
        return rgb,segment(rgb),True

def cutout(rgb,alpha):
    x1,y1,x2,y2=bbox(alpha)
    return rgb[y1:y2,x1:x2],alpha[y1:y2,x1:x2]

def composite(source,mask,ref,alpha,box=None):
    # Inpainting is deliberately classical and local; it cannot reconstruct hidden structure.
    binary=(mask>.12).astype(np.uint8)*255
    removal=cv2.dilate(binary,np.ones((7,7),np.uint8))
    cleaned=cv2.inpaint(source,removal,5,cv2.INPAINT_TELEA)
    x1,y1,x2,y2=box or bbox(mask)
    h,w=source.shape[:2]; rh,rw=ref.shape[:2]
    scale=min((x2-x1)/rw,(y2-y1)/rh)*1.06
    nw=max(2,round(rw*scale));nh=max(2,round(rh*scale));x=round((x1+x2-nw)/2);y=round(y2-nh)
    rgb=cv2.resize(ref,(nw,nh));a=cv2.resize(alpha,(nw,nh))[:,:,None]
    lx=max(0,x);ly=max(0,y);rx=min(w,x+nw);ry=min(h,y+nh)
    if rx>lx and ry>ly:
        aa=a[ly-y:ry-y,lx-x:rx-x];part=rgb[ly-y:ry-y,lx-x:rx-x]
        cleaned[ly:ry,lx:rx]=(part*aa+cleaned[ly:ry,lx:rx]*(1-aa)).astype(np.uint8)
    return cleaned

def analyze(job):
    cap=cv2.VideoCapture(str(job['dir']/'source'))
    fps=cap.get(cv2.CAP_PROP_FPS);n=cap.get(cv2.CAP_PROP_FRAME_COUNT);ok,bgr=cap.read();cap.release()
    duration=n/max(fps,1)
    if not ok or not math.isfinite(duration) or not 3<=duration<=8.1: raise ValueError('A 必须是可解码的 3–8 秒短视频。')
    source=cv2.cvtColor(shrink(bgr),cv2.COLOR_BGR2RGB)
    job.update(progress=15,message='正在本机识别 A 中的主角…')
    mask=segment(source)
    if job.get('cancel'): return
    job.update(progress=50,message='正在本机移除 B 的照片背景…')
    rgb,alpha,isvideo=read_ref(job['dir']/'reference');rgb,alpha=cutout(rgb,alpha)
    x1,y1,x2,y2=bbox(mask); ratio=(x2-x1)/(y2-y1)/(rgb.shape[1]/rgb.shape[0])
    warnings=['不会生成 B 的新姿势；照片 B 是一张抠图，视频 B 使用自己的动作。','原宠物区域用局部像素修补，复杂背景可能出现模糊或涂抹。']
    if ratio<.6 or ratio>1.7: warnings.insert(0,'A 与 B 的轮廓比例差异较大，可能是姿态不同。建议换成相近姿态的 B；本机轻量版无法把睡姿重建为坐姿。')
    Image.fromarray(np.dstack([rgb,(alpha*255).astype(np.uint8)])).save(job['dir']/'cutout.png')
    tint=source.copy();tint[mask>.5]=(source[mask>.5]*.45+np.array([120,220,150])*.55).astype(np.uint8)
    Image.fromarray(tint).save(job['dir']/'mask.png')
    Image.fromarray(source).save(job['dir']/'original.png')
    Image.fromarray(composite(source,mask,rgb,alpha)).save(job['dir']/'preview.png')
    job.update(duration=duration,width=source.shape[1],height=source.shape[0],warnings=warnings,reference_video=isvideo,progress=100,message='先检查分割和第一帧；效果不合适就换素材。',status='review')

def render(job):
    cap=cv2.VideoCapture(str(job['dir']/'source'));reference=cv2.VideoCapture(str(job['dir']/'reference')) if job['reference_video'] else None
    fps=12;n=round(job['duration']*fps);w,h=job['width'],job['height']
    writer=imageio_ffmpeg.write_frames(str(job['dir']/'silent.mp4'),(w,h),fps=fps,codec='libx264',pix_fmt_in='rgb24',pix_fmt_out='yuv420p',macro_block_size=1,ffmpeg_log_level='error',output_params=['-movflags','+faststart'])
    writer.send(None);rgba=np.asarray(Image.open(job['dir']/'cutout.png'));ref=rgba[:,:,:3];alpha=rgba[:,:,3]/255
    previous=None;lastbox=None;lastmask=None
    try:
        for i in range(n):
            if job.get('cancel'): return
            cap.set(cv2.CAP_PROP_POS_MSEC,i/fps*1000);ok,bgr=cap.read()
            if not ok: raise ValueError('A 中途解码失败，没有生成完整结果。')
            rgb=cv2.cvtColor(cv2.resize(bgr,(w,h)),cv2.COLOR_BGR2RGB)
            gray=cv2.cvtColor(rgb,cv2.COLOR_RGB2GRAY)
            # Segment every fourth frame; optical flow propagates the mask between detections.
            if i%4==0 or lastmask is None: mask=segment(rgb)
            else:
                flow=cv2.calcOpticalFlowFarneback(gray,previous,None,.5,3,21,3,5,1.2,0)
                grid=np.stack(np.meshgrid(np.arange(w),np.arange(h)),axis=-1).astype(np.float32)+flow
                mask=cv2.remap(lastmask,grid,None,cv2.INTER_LINEAR,borderMode=cv2.BORDER_CONSTANT)
            box=np.array(bbox(mask),dtype=float)
            if lastbox is not None: box=.65*box+.35*lastbox
            if reference is not None:
                d=reference.get(cv2.CAP_PROP_FRAME_COUNT)/max(reference.get(cv2.CAP_PROP_FPS),1)
                reference.set(cv2.CAP_PROP_POS_MSEC,(i/fps%d)*1000);rok,rbgr=reference.read()
                if not rok: raise ValueError('B 视频中途解码失败。')
                if i%4==0:
                    rr=cv2.cvtColor(shrink(rbgr,768),cv2.COLOR_BGR2RGB);ref,alpha=cutout(rr,segment(rr))
            writer.send(np.ascontiguousarray(composite(rgb,mask,ref,alpha,tuple(box.astype(int)))))
            previous=gray;lastmask=mask;lastbox=box
            job.update(progress=round((i+1)/n*95),message=f'本机处理帧 {i+1} / {n} · 不外发素材')
    finally:
        writer.close();cap.release()
        if reference is not None: reference.release()
    if job.get('cancel'):return
    # Copy the original soundtrack when present. No external services are involved.
    cmd=[imageio_ffmpeg.get_ffmpeg_exe(),'-v','error','-y','-i',str(job['dir']/'silent.mp4'),'-i',str(job['dir']/'source'),'-map','0:v:0','-map','1:a:0?','-c:v','copy','-c:a','aac','-t',str(job['duration']),'-movflags','+faststart',str(job['dir']/'result.mp4')]
    subprocess.run(cmd,check=True,timeout=45,capture_output=True)
    job.update(status='done',progress=100,message='本地分割替换已导出。请检查边缘和背景；这不是生成式动作迁移。')
