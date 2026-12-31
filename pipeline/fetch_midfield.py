# Wider ring of Overture footprints and CNBH-10m for the mid-field (District buildings are excluded later).
import duckdb,time,os,rasterio
from rasterio.warp import transform_bounds
from rasterio.windows import from_bounds
from fetch_overture import proxy_setting
BOX=(113.17,22.99,113.47,23.24)
con=duckdb.connect()
con.execute(f"INSTALL httpfs; LOAD httpfs; INSTALL spatial; LOAD spatial; {proxy_setting()} SET http_timeout=180000; SET http_retries=10; SET threads=4;")
idx=con.execute(f"""SELECT assets FROM read_parquet('https://stac.overturemaps.org/2026-10-21.0/collections.parquet')
 WHERE collection='building' AND bbox.xmin<{BOX[2]} AND bbox.xmax>{BOX[0]} AND bbox.ymin<{BOX[3]} AND bbox.ymax>{BOX[1]}""").fetchall()
urls=[r[0]['aws']['href'] for r in idx]; print(len(urls),flush=True)
ul=",".join(f"'{u}'" for u in urls); t=time.time()
con.execute(f"""COPY (SELECT height,num_floors,geometry FROM read_parquet([{ul}]) WHERE bbox.xmin<{BOX[2]} AND bbox.xmax>{BOX[0]} AND bbox.ymin<{BOX[3]} AND bbox.ymax>{BOX[1]}) TO 'data-raw/overture/mid_buildings.parquet' (FORMAT parquet)""")
print('footprints',con.execute("select count(*) from 'data-raw/overture/mid_buildings.parquet'").fetchone(),round(time.time()-t),'s',flush=True)
os.environ.update(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR', GDAL_HTTP_TIMEOUT='300', GDAL_HTTP_MAX_RETRY='12', GDAL_HTTP_RETRY_DELAY='5', GDAL_HTTP_MERGE_CONSECUTIVE_RANGES='YES', VSI_CACHE='TRUE', GDAL_CACHEMAX='1024', CPL_VSIL_CURL_CHUNK_SIZE='1048576')
with rasterio.open('/vsicurl/https://zenodo.org/api/records/7827315/files/CNBH10m_X113Y23.tif/content') as s:
    bb=transform_bounds('EPSG:4326',s.crs,*BOX); w=from_bounds(*bb,s.transform).round_offsets().round_lengths()
    w=w.intersection(rasterio.windows.Window(0,0,s.width,s.height))
    a=s.read(1,window=w); p=s.profile; p.update(driver='GTiff',height=a.shape[0],width=a.shape[1],transform=s.window_transform(w),compress='deflate',tiled=True,blockxsize=256,blockysize=256,bigtiff='no')
    with rasterio.open('data-raw/heights/cnbh_mid.tif','w',**p) as d: d.write(a,1)
    print('cnbh',a.shape,flush=True)
