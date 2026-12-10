import random, sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw

OUT=Path(sys.argv[1]); W,H=980,550
x,y=np.meshgrid(np.arange(W,dtype=np.float32),np.arange(H,dtype=np.float32))
rng=np.random.default_rng(17); grain=rng.normal(0,.66,(H,W))

def glow(cx,cy,sx,sy):
    return np.exp(-(((x-cx)/sx)**2+((y-cy)/sy)**2)*1.45)

# Orthographic distance field: overlapping 3D ellipsoids with smooth blending.
clouds=[(511,305,17,99,62,57),(521,274,4,76,77,74),(575,228,0,70,79,76),(643,274,-12,76,65,64),(700,300,17,62,47,50),(472,306,-6,55,51,48),(416,320,14,45,33,39),(590,315,33,104,48,54),(651,322,51,72,41,46),(546,301,62,59,46,43)]

def ds(x,y,z,scale=1,offset=0):
    X=569+(x-569)/scale; Y=272+(y-272-offset)/scale
    best=np.full_like(X, 1e4)
    for cx,cy,cz,rx,ry,rz in clouds:
        t=(np.sqrt(((X-cx)/rx)**2+((Y-cy)/ry)**2+((z/scale-cz)/rz)**2)-1)*min(rx,ry,rz)*scale
        k=25*scale; h=np.clip(.5+.5*(t-best)/k,0,1); best=t*(1-h)+best*h-k*h*(1-h)
    return best+.63*np.sin(X*.060+z*.038)*np.cos(Y*.077-z*.049)+.49*np.sin(X*.041-Y*.042+z*.08)

def compose(img,layer):
    return np.asarray(Image.alpha_composite(Image.fromarray(np.uint8(np.clip(img,0,255))).convert('RGBA'),layer).convert('RGB'),dtype=np.float32)

def make(theme):
    night=theme=='night'; rain=theme=='rain'; clear=theme=='clear'
    img=np.array([9,24,23])+glow(638,289,341,238)[...,None]*np.array([13,34,45] if night else [19,43,44] if rain else [24,61,48]); img+=grain[...,None]
    if not rain: img+=glow(646,183,180,151)[...,None]*np.array([20,24,31] if night else [50,43,17])
    layer=Image.new('RGBA',(W,H)); d=ImageDraw.Draw(layer); r=random.Random(329); cx,cy=611,266
    for i,rad in enumerate([133,166,201,242,286,333]): d.ellipse((cx-rad,cy-rad,cx+rad,cy+rad),outline=(118,205,167,max(11,36-i*4)),width=1)
    d.line((179,cy,969,cy),fill=(102,170,153,20)); d.line((cx,14,cx,528),fill=(102,170,153,20))
    for i in range(123): d.point((r.uniform(260,954),r.uniform(21,407)),fill=(166,242,202,r.randint(22,95)))
    for px,py,size,alpha in [(828,113,7,125),(765,59,4,100),(361,147,4,103),(874,287,4,74),(451,90,3,69),(909,198,3,78),(340,259,3,75),(752,248,4,60),(521,124,4,61)]:
        d.line((px-size,py,px+size,py),fill=(167,243,202,alpha)); d.line((px,py-size,px,py+size),fill=(167,243,202,alpha)); d.point((px,py),fill=(230,255,235,215))
    img=compose(img,layer)
    # Layered ridgelines and light mist.
    for idx,peaks in enumerate([[490,421,432,371,397,366,417,393,410,354,389,345,381,333,387],[509,478,439,454,407,440,420,453,419,436,399,421,385,410,391],[552,528,493,471,486,445,469,452,478,453,467,438,444,404,436],[556,550,521,495,515,479,463,495,499,482,508,481,469,446,465]]):
        sx=np.arange(W); base=np.interp(sx,np.linspace(0,W-1,len(peaks)),peaks)+rng.normal(0,1.15,W)+np.sin(sx*.09)*2+np.sin(sx*.22)*1.5
        solid=np.clip((y-base+.7)/1.6,0,1)[...,None]; slope=np.clip(np.gradient(base)*.22+.58,.12,1)
        light=(np.exp(-np.maximum(0,y-base)/(71+idx*12))*slope)[...,None]
        dark=np.array([(22,48,44),(13,33,32),(10,28,26),(9,23,23)][idx]); lit=np.array([(63,111,92),(46,86,72),(30,62,51),(20,42,37)][idx]); color=dark+light*(lit-dark)+grain[...,None]*.7
        img=img*(1-solid)+color*solid
        if idx<3: img+=glow(653,406+38*idx,242,25)[...,None]*np.array([4,11,9])
    if not rain:
        sx,sy,rr=(662,171,103) if not clear else (613,243,132); rsq=((x-sx)**2+(y-sy)**2)/rr**2; alpha=np.clip((1-rsq)*rr/2,0,1)[...,None]; nz=np.sqrt(np.maximum(1-rsq,0)); shade=np.clip((-.33*(x-sx)-.37*(y-sy))/rr+.8*nz+.125,0,1)[...,None]
        if night:
            craters=np.zeros_like(x)
            for ax,ay,rad,val in [(619,129,12,34),(675,152,23,31),(689,113,17,21),(630,192,16,36),(678,207,27,21),(712,178,11,29),(652,160,6,24),(622,147,5,38),(645,110,12,31)]:
                dist=np.hypot(x-ax,y-ay)/rad; craters+=np.exp(-dist**5)*val*(.79+np.sin(x*.78+y*.32)*.11)-np.exp(-((dist-.94)/.15)**2)*.19*val
            cols=np.array([74,113,132])+shade*np.array([139,130,118])-craters[...,None]
        else:
            cols=np.array([153,81,19])+shade*np.array([101,153,133])+np.clip(rsq-.62,0,.38)[...,None]*np.array([60,19,-10]); cols+=np.sin(x*.17+y*.12)[...,None]*1.49+np.cos(y*.13-x*.09)[...,None]*1.2
        img=img*(1-alpha)+(cols+grain[...,None]*1.65)*alpha
    # Ray march the sculpture and shade its surface normal and ambient occlusion.
    sub=(slice(128,429),slice(351,802)); xp,yp=x[sub],y[sub]; scale=.74 if clear else 1; off=77 if clear else 12 if night else 0; z=np.full_like(xp,-193)
    for _ in range(42):
        dd=ds(xp,yp,z,scale,off); z+=np.where((z<142)&(dd>.36),np.maximum(dd*.88,.32),0)
    hit=(ds(xp,yp,z,scale,off)<.78)&(z<142)
    nx,ny,nz=(ds(xp+.7,yp,z,scale,off)-ds(xp-.7,yp,z,scale,off),ds(xp,yp+.7,z,scale,off)-ds(xp,yp-.7,z,scale,off),ds(xp,yp,z+.7,scale,off)-ds(xp,yp,z-.7,scale,off)); mag=np.maximum(np.sqrt(nx*nx+ny*ny+nz*nz),1e-5); nx/=mag; ny/=mag; nz/=mag
    lam=np.clip(nx*-.20+ny*-.68+nz*-.71,0,1); second=np.clip(nx*.81-ny*.27+nz*.23,0,1); ao=np.zeros_like(xp)
    for delta in [7,15,27,48]: ao+=np.maximum(delta-ds(xp+nx*delta,yp+ny*delta,z+nz*delta,scale,off),0)/delta
    front=np.array([128,156,174] if rain else [142,171,188] if night else [179,191,169]); amb=np.array([35,61,69] if rain else [35,61,76] if night else [47,72,71]); rim=np.array([29,57,67] if rain or night else [72,69,34]); refl=np.array([10,28,33])
    col=(np.sqrt(lam)[...,None]*front+amb)*np.clip(1-ao*.3,.35,1)[...,None]+np.power(second,1.4)[...,None]*rim+np.maximum(ny*.81-nz*.2,0)[...,None]*refl
    col+=grain[sub][...,None]*1.7+np.clip(-ny-.63,0,.35)[...,None]*np.array([38,39,29])
    img[sub]=np.where(hit[...,None],col,img[sub]); img=Image.fromarray(np.uint8(np.clip(img,0,255)))
    if rain:
        layer=Image.new('RGBA',(W,H)); d=ImageDraw.Draw(layer)
        for i in range(58):
            px=r.uniform(428,754); py=r.uniform(354,444); length=r.uniform(7,23); d.line((px,py,px-length*.60,py+length),fill=(115,205,234,r.randint(26,112)),width=r.randint(1,2))
        img=Image.alpha_composite(img.convert('RGBA'),layer).convert('RGB')
    img.save(OUT/f'scene-{theme}.webp',quality=89,method=6)

for theme in ['cloud','night','rain','clear']: make(theme)
