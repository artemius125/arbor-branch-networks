"""Conservative layer checks; enclosed micro-holes have material on both sides."""
from shapely.geometry import Polygon, GeometryCollection
from shapely.ops import unary_union
from shapely.affinity import translate
from shapely.geometry import box
import math

def enclosed_microbridges(previous,uncovered,max_span):
    if max_span<=0 or uncovered.is_empty:return GeometryCollection(),0.
    polygons=[previous] if previous.geom_type=='Polygon' else list(previous.geoms) if hasattr(previous,'geoms') else []
    covered=[];largest=0.
    for polygon in polygons:
        if polygon.geom_type!='Polygon':continue
        for ring in polygon.interiors:
            hole=Polygon(ring);x0,y0,x1,y1=hole.bounds
            # A bridge can cross the short axis; the closed ring supplies anchors
            # on both sides. Exterior ledges and floating islands never qualify.
            span=min(x1-x0,y1-y0)
            if span<=max_span:
                part=uncovered.intersection(hole)
                if not part.is_empty:covered.append(part);largest=max(largest,span)
    return unary_union(covered) if covered else GeometryCollection(),largest

def supported_microbridges(previous,uncovered,max_span,anchor_inset=.1):
    """Cover only areas with actual opposing anchors within a bounded span.

    Intersecting two translated anchor polygons is an exact set test: every
    covered point has material on both sides at the recorded distances.
    """
    if max_span<=0 or uncovered.is_empty:return GeometryCollection(),0.
    anchors=previous.buffer(-anchor_inset)
    pieces=[uncovered] if uncovered.geom_type=='Polygon' else list(uncovered.geoms)
    regions=[];largest=0.;steps=16;increment=max_span/steps
    for piece in pieces:
        if piece.is_empty:continue
        x0,y0,x1,y1=piece.bounds;local=anchors.intersection(box(x0-max_span,y0-max_span,x1+max_span,y1+max_span))
        if local.is_empty:continue
        remaining=piece
        for angle_index in range(8):
            angle=angle_index*math.pi/8;ux,uy=math.cos(angle),math.sin(angle)
            behind=[None]+[translate(local,ux*i*increment,uy*i*increment).intersection(piece) for i in range(1,steps)]
            ahead=[None]+[translate(local,-ux*i*increment,-uy*i*increment).intersection(piece) for i in range(1,steps)]
            for total in range(2,steps+1):
                for left in range(1,total):
                    right=total-left
                    if behind[left].is_empty or ahead[right].is_empty:continue
                    part=remaining.intersection(behind[left]).intersection(ahead[right])
                    if part.area>1e-12:
                        regions.append(part);largest=max(largest,total*increment);remaining=remaining.difference(part)
                    if remaining.area<1e-10:break
                if remaining.area<1e-10:break
            if remaining.area<1e-10:break
    return unary_union(regions) if regions else GeometryCollection(),largest
