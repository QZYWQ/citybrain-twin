# Sentinel-2 L2A true colour for the Far Field (free and open Copernicus data).
import os, json, urllib.request, rasterio, numpy as np, time
from rasterio.warp import transform_bounds
from rasterio.windows import from_bounds
os.environ.update(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR', CPL_VSIL_CURL_ALLOWED_EXTENSIONS='.tif', GDAL_HTTP_TIMEOUT='180', GDAL_HTTP_MAX_RETRY='8', GDAL_HTTP_RETRY_DELAY='4', GDAL_HTTP_MERGE_CONSECUTIVE_RANGES='YES')
req=urllib.request.Request('https://earth-search.aws.element84.com/v1/search',method='POST',headers={'Content-Type':'application/json'},
 data=json.dumps({"collections":["sentinel-2-l2a"],"intersects":{"type":"Point","coordinates":[113.315,23.111]},"datetime":"2023-10-01T00:00:00Z/2026-04-01T00:00:00Z","limit":80,"query":{"eo:cloud_cover":{"lt":12}}}).encode())
op=urllib.request.build_opener(urllib.request.ProxyHandler())
fs=json.load(op.open(req,timeout=120))['features']
fs=[f for f in fs if '49QGF' in f['id']]
fs.sort(key=lambda f:(f['properties'].get('s2:nodata_pixel_percentage',0)>5,f['properties']['eo:cloud_cover']))
print([ (f['id'],round(f['properties']['eo:cloud_cover'],2),round(f['properties'].get('s2:nodata_pixel_percentage',0),1)) for f in fs[:8]],flush=True)
it=fs[0]; print('use',it['id'],flush=True)
json.dump({'id':it['id'],'datetime':it['properties']['datetime'],'cloud':it['properties']['eo:cloud_cover']},open('data-raw/s2/used.json','w'))
FAR=(113.04,22.86,113.60,23.36)
out=[]
for band,key in (('R','red'),('G','green'),('B','blue')):
    href=it['assets'][key]['href']
    with rasterio.open('/vsicurl/'+href) as s:
        bb=transform_bounds('EPSG:4326',s.crs,*FAR)
        w=from_bounds(*bb,s.transform).round_offsets().round_lengths()
        a=s.read(1,window=w,out_shape=(int(w.height)//2,int(w.width)//2)); out.append(a)
        tr=s.window_transform(w)*rasterio.Affine.scale(2)
        crs=s.crs
        print(band,a.shape,a.min(),a.max(),flush=True)
arr=np.stack(out)
with rasterio.open('data-raw/s2/far_rgb.tif','w',driver='GTiff',height=arr.shape[1],width=arr.shape[2],count=3,dtype=arr.dtype,crs=crs,transform=tr,compress='deflate') as d: d.write(arr)
print('done',arr.shape,flush=True)
