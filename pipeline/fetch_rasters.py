# Clip open rasters for the Far Field window: Copernicus DEM GLO-30, ESA WorldCover 2021, Sentinel-2 L2A RGB.
import os, json, urllib.request, rasterio, numpy as np
from rasterio.windows import from_bounds
from rasterio.merge import merge
os.environ.update(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR', CPL_VSIL_CURL_ALLOWED_EXTENSIONS='.tif', GDAL_HTTP_TIMEOUT='120', GDAL_HTTP_MAX_RETRY='6', GDAL_HTTP_RETRY_DELAY='3')
FAR=(112.95,22.80,113.68,23.42)   # ~75 x 69 km around the District
def dem():
    srcs=[]
    for lat in (22,23):
        for lon in (112,113):
            n=f"Copernicus_DSM_COG_10_N{lat:02d}_00_E{lon:03d}_00_DEM"
            srcs.append(rasterio.open(f"/vsicurl/https://copernicus-dem-30m.s3.amazonaws.com/{n}/{n}.tif"))
    arr,tr=merge(srcs,bounds=FAR,nodata=-32768)
    prof=srcs[0].profile; prof.update(height=arr.shape[1],width=arr.shape[2],transform=tr,count=1,compress='deflate',driver='GTiff',blockxsize=512,blockysize=512,tiled=True)
    with rasterio.open('data-raw/dem/dem.tif','w',**prof) as d: d.write(arr)
    print('dem',arr.shape,float(arr.min()),float(arr.max()),flush=True)
def wc():
    url="/vsicurl/https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N21E111_Map.tif"
    url2="/vsicurl/https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N21E114_Map.tif"
    D=(113.27,23.07,113.36,23.15)
    with rasterio.open(url) as s:
        print('wc bounds',s.bounds)
        w=from_bounds(*D,s.transform); a=s.read(1,window=w,boundless=True,fill_value=0); tr=s.window_transform(w)
        p=s.profile; p.update(height=a.shape[0],width=a.shape[1],transform=tr,compress='deflate',tiled=True,blockxsize=512,blockysize=512)
        p.pop('photometric',None)
        with rasterio.open('data-raw/worldcover/wc.tif','w',**p) as d: d.write(a,1)
        print('wc',a.shape,np.unique(a,return_counts=True),flush=True)
for name,fn in (('dem',dem),('wc',wc)):
    try: fn()
    except Exception as e: print(name,'FAILED',repr(e)[:400],flush=True)
