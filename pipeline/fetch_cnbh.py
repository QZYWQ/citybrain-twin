# Range-read only the District window of CNBH-10m (CC BY 4.0, Zenodo 7827315).
import os, rasterio, numpy as np, time
from rasterio.warp import transform_bounds
from rasterio.windows import from_bounds
os.environ.update(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR', GDAL_HTTP_TIMEOUT='300', GDAL_HTTP_MAX_RETRY='12', GDAL_HTTP_RETRY_DELAY='5', GDAL_HTTP_MERGE_CONSECUTIVE_RANGES='YES', VSI_CACHE='TRUE', GDAL_CACHEMAX='512', CPL_VSIL_CURL_CHUNK_SIZE='1048576')
url='/vsicurl/https://zenodo.org/api/records/7827315/files/CNBH10m_X113Y23.tif/content'
t=time.time()
with rasterio.open(url) as s:
    print(s.crs,s.bounds,s.res,s.shape,s.dtypes,s.nodata,s.profile.get('blockxsize'),s.profile.get('blockysize'),s.profile.get('interleave'),'overviews',s.overviews(1),flush=True)
    print('wgs',transform_bounds(s.crs,'EPSG:4326',*s.bounds),flush=True)
    bb=transform_bounds('EPSG:4326',s.crs,113.262,23.066,113.368,23.156)
    w=from_bounds(*bb,s.transform).round_offsets().round_lengths()
    print('window',w,flush=True)
    a=s.read(1,window=w)
    p=s.profile; p.update(driver='GTiff',height=a.shape[0],width=a.shape[1],transform=s.window_transform(w),compress='deflate',tiled=True,blockxsize=256,blockysize=256,bigtiff='no')
    with rasterio.open('data-raw/heights/cnbh_district.tif','w',**p) as d: d.write(a,1)
    print('done',a.shape,a.min(),a.max(),round(time.time()-t),'s',flush=True)
