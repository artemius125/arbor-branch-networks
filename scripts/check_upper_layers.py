#!/usr/bin/env python3
"""Slice the exported STL at actual print heights; check the interface region.
Uses polygon contours plus a raster coverage measurement, not G-code simulation.
"""
import argparse,json,math,hashlib
import numpy as np
from scipy.ndimage import distance_transform_edt
from shapely.geometry import MultiLineString
from shapely import build_area
from layer_geometry import supported_microbridges
p=argparse.ArgumentParser();p.add_argument('stl');p.add_argument('--start',type=float,default=46);p.add_argument('--plate-bottom',type=float,default=57);p.add_argument('--stop',type=float,default=60);p.add_argument('--layer',type=float,default=.2);p.add_argument('--pitch',type=float,default=.1);p.add_argument('--angle',type=float,default=45);p.add_argument('--geometry-tolerance',type=float,default=.03);p.add_argument('--report');p.add_argument('--whole-model',action='store_true');p.add_argument('--bridge-span',type=float,default=0.);
a=p.parse_args()
raw=np.memmap(a.stl,dtype=np.dtype([('normal','<f4',(3,)),('vertices','<f4',(3,3)),('attribute','<u2')]),mode='r',offset=84)
tri=raw['vertices'];minimum_z=float(tri[:,:,2].min());maximum_z=float(tri[:,:,2].max());
if a.whole_model:a.start=0.;a.stop=maximum_z
low=tri[:,:,2].min(axis=1).astype(np.float64);high=tri[:,:,2].max(axis=1).astype(np.float64);keep=(high>a.start-a.layer)&(low<a.stop);tri=np.asarray(tri[keep],dtype=np.float64);low=low[keep];high=high[keep]
x0,y0=tri[:,:,:2].min(axis=(0,1))-2;x1,y1=tri[:,:,:2].max(axis=(0,1))+2
nx=int(np.ceil((x1-x0)/a.pitch))+1;ny=int(np.ceil((y1-y0)/a.pitch))+1

last_polygon=None
def section(z):
 global last_polygon
 t=tri[(low<=z)&(high>z)];starts=t;ends=np.roll(t,-1,axis=1)
 crossing=((starts[:,:,2]<=z)&(ends[:,:,2]>z))|((ends[:,:,2]<=z)&(starts[:,:,2]>z))
 den=ends[:,:,2]-starts[:,:,2];alpha=np.divide(z-starts[:,:,2],den,out=np.zeros_like(den),where=den!=0)
 intersections=(starts[:,:,:2]+alpha[:,:,None]*(ends[:,:,:2]-starts[:,:,:2]))[crossing]
 if len(intersections)%2:raise ValueError('Odd number of section intersections')
 lines=intersections.reshape(-1,2,2);last_polygon=build_area(MultiLineString(np.round(lines,6).tolist()));A=lines[:,0];B=lines[:,1]
 lo=np.minimum(A[:,1],B[:,1]);hi=np.maximum(A[:,1],B[:,1]);first=np.ceil((lo-y0)/a.pitch).astype(np.int64);last=np.ceil((hi-y0)/a.pitch).astype(np.int64)
 rows=[];xs=[]
 for k in range(int(np.max(last-first,initial=0))):
  r=first+k;valid=(r<last)&(r>=0)&(r<ny)&(B[:,1]!=A[:,1]);rv=r[valid];av=A[valid];bv=B[valid]
  rows.append(rv);xs.append(av[:,0]+(y0+rv*a.pitch-av[:,1])/(bv[:,1]-av[:,1])*(bv[:,0]-av[:,0]))
 result=np.zeros((ny,nx),dtype=bool)
 if not rows:return result
 rows=np.concatenate(rows);xs=np.concatenate(xs);order=np.lexsort((xs,rows));rows=rows[order];xs=xs[order]
 unique,offset,counts=np.unique(rows,return_index=True,return_counts=True)
 if np.any(counts%2):raise ValueError('Open slice contours at height '+str(z))
 for r,begin,count in zip(unique,offset,counts):
  for l,h in xs[begin:begin+count].reshape(-1,2):
   left=max(0,int(np.ceil((l-x0)/a.pitch)));right=min(nx,int(np.ceil((h-x0)/a.pitch)));result[r,left:right]=True
 return result

heights=np.arange(a.layer/2 if a.whole_model else math.ceil((a.start-a.layer)/a.layer)*a.layer+a.layer/2,a.stop,a.layer)
previous=None;previous_polygon=None;layers=[];first_layer_area=None;allowance=a.layer*math.tan(math.radians(a.angle));raster_error=math.sqrt(2)*a.pitch
for z in heights:
 current=section(float(z))
 if first_layer_area is None:first_layer_area=float(last_polygon.area)
 if abs(last_polygon.area-float(current.sum()*a.pitch*a.pitch))>max(2.,float(current.sum()*a.pitch*a.pitch)*.01):raise ValueError('Polygon/raster section area mismatch at '+str(z))
 if previous is not None:
  distance=distance_transform_edt(~previous)*a.pitch
  unsupported=current&(distance>allowance+raster_error+1e-9)
  uncovered=last_polygon.difference(previous_polygon.buffer(allowance+a.geometry_tolerance,quad_segs=12))
  exact_unsupported=uncovered.area
  bridge,max_bridge_span=supported_microbridges(previous_polygon,uncovered,a.bridge_span)
  unsupported_after_bridges=uncovered.difference(bridge).area
  layers.append({'z_mm':round(float(z),4),'area_mm2':round(float(current.sum()*a.pitch*a.pitch),4),'unsupported_pixels':int(unsupported.sum()),'exact_unsupported_area_mm2':float(exact_unsupported),'unsupported_after_bridges_mm2':float(unsupported_after_bridges),'microbridge_area_mm2':float(bridge.area),'microbridge_span_mm':float(max_bridge_span),'exact_section_area_mm2':float(last_polygon.area),'max_distance_to_previous_mm':round(float(distance[current].max(initial=0)),5)})
 previous=current;previous_polygon=last_polygon
plate=np.zeros((1,1),dtype=bool);unbacked=plate.copy()
if not a.whole_model:
 below=section(a.plate_bottom-a.layer/2);plate=section(a.plate_bottom+a.layer/2);unbacked=plate&~below
report={'file':a.stl.split('/')[-1],'layer_height_mm':a.layer,'raster_pitch_mm':a.pitch,'angle_from_vertical_deg':a.angle,'lateral_allowance_per_layer_mm':allowance,'raster_distance_tolerance_mm':raster_error,'region_start_mm':a.start,'region_stop_mm':a.stop,'checked_layer_pairs':len(layers),'upper_plate_pixels':int(plate.sum()),'upper_plate_unbacked_pixels_directly_below':int(unbacked.sum()),'upper_plate_direct_support_percent':100*(1-int(unbacked.sum())/max(1,int(plate.sum()))),'geometry_tolerance_mm':a.geometry_tolerance,'exact_unsupported_area_mm2_total':sum(r['exact_unsupported_area_mm2']for r in layers),'unsupported_pixels_total':sum(r['unsupported_pixels']for r in layers),'layers':layers}
with open(a.stl,'rb')as f:report['sha256']=hashlib.file_digest(f,'sha256').hexdigest()
report['mode']='whole-model' if a.whole_model else 'upper-interface'
report['on_build_plate']=abs(minimum_z)<=a.geometry_tolerance and first_layer_area>0
report['plate_coverage_passed']=None if a.whole_model else report['upper_plate_unbacked_pixels_directly_below']==0
report['strict_layer_growth_passed']=report['exact_unsupported_area_mm2_total']<1e-5
report['microbridge_limit_mm']=a.bridge_span
report['microbridge_anchor_inset_mm']=.1
report['microbridge_area_mm2_total']=sum(r['microbridge_area_mm2'] for r in layers)
report['max_microbridge_span_mm']=max((r['microbridge_span_mm'] for r in layers),default=0)
report['unsupported_after_bridges_mm2_total']=sum(r['unsupported_after_bridges_mm2'] for r in layers)
report['print_profile_passed']=report['unsupported_after_bridges_mm2_total']<1e-5
report['passed']=report['print_profile_passed'] and (report['on_build_plate'] if a.whole_model else report['plate_coverage_passed'])
if a.whole_model:
 for key in ['upper_plate_pixels','upper_plate_unbacked_pixels_directly_below','upper_plate_direct_support_percent']:report.pop(key)
text=json.dumps(report,indent=2)
if a.report:
 with open(a.report,'w')as f:f.write(text+'\n')
print(json.dumps({k:v for k,v in report.items()if k!='layers'},indent=2),flush=True)
if not report['passed']:print('Failed layers:',[r for r in layers if r['unsupported_after_bridges_mm2']>1e-7],flush=True);raise SystemExit(2)
