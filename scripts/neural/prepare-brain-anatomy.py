"""Offline build of the artistic anatomical scaffold, from a CC0 MRI-derived GLB.
Requires numpy and scipy only when regenerating; no Python in the app.
"""
import argparse
import gzip
import hashlib
import json
import pathlib
import struct

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import dijkstra
from scipy.spatial import cKDTree

parser = argparse.ArgumentParser()
parser.add_argument("source", type=pathlib.Path)
parser.add_argument("output", type=pathlib.Path)
args = parser.parse_args()
raw = args.source.read_bytes()
size, chunk_type = struct.unpack_from("<II", raw, 12)
assert chunk_type == 0x4E4F534A
gltf = json.loads(raw[20:20+size])
binary = memoryview(raw)[28+size:]
center = np.array([0.43956375, 24.58977127, -9.41445923])
scale = 65.0
args.output.mkdir(parents=True, exist_ok=True)
rng = np.random.default_rng(590438)
def access(index):
    a = gltf["accessors"][index]
    v = gltf["bufferViews"][a["bufferView"]]
    dtype = {5126: "<f4", 5123: "<u2", 5125: "<u4"}[a["componentType"]]
    columns = {"VEC3": 3, "SCALAR": 1}[a["type"]]
    assert "byteStride" not in v and "sparse" not in a
    return np.frombuffer(binary, dtype=dtype, count=a["count"]*columns,
                         offset=v.get("byteOffset",0)+a.get("byteOffset",0)).reshape(-1, columns)
def save(name, data):
    path = args.output / name
    compressed = gzip.compress(data, compresslevel=9, mtime=0)
    if len(compressed) > 350000:
        for index, offset in enumerate(range(0, len(compressed), 300000)):
            chunk = path.with_name(path.name.replace(".bin.gz", f"-{index}.bin.gz"))
            chunk.write_bytes(compressed[offset:offset+300000])
        path.unlink(missing_ok=True)
    else:
        path.write_bytes(compressed)
    print(name, len(compressed))
meshes = {m["name"]:m for m in gltf["meshes"]}
for name, source in [("cortex","unified-cortex"),("cerebellum","cerebellum"),("stem","brain-stem")]:
    prim = meshes[source]["primitives"][0]
    pts = (access(prim["attributes"]["POSITION"]).astype(np.float64) - center) / scale
    triangles = access(prim["indices"]).reshape(-1,3).astype(np.int32)
    assert np.max(np.abs(pts))*10000 < 32767
    save(f"{name}-vertices.bin.gz", np.round(pts*10000).astype("<i2").tobytes())
    # Delta + zigzag/LEB128 preserves the exact triangles while avoiding a large u32 asset.
    values = triangles.ravel()
    packed_indices = bytearray()
    previous = 0
    for index in values:
        delta = int(index) - previous
        previous = int(index)
        value = (delta << 1) ^ (delta >> 31)
        while value >= 128:
            packed_indices.append((value & 127) | 128)
            value >>= 7
        packed_indices.append(value)
    save(f"{name}-indices.bin.gz", bytes(packed_indices))
    # Decorative (not learned) organic filaments following the actual cortical folds.
    # Construct a weighted adjacency graph; select spatially distributed surface anchors.
    undirected = np.unique(np.sort(np.concatenate((triangles[:,[0,1]],triangles[:,[1,2]],triangles[:,[2,0]])),axis=1),axis=0)
    weights = np.linalg.norm(pts[undirected[:,0]]-pts[undirected[:,1]],axis=1)
    start,end = undirected.T
    network = coo_matrix((np.r_[weights,weights],(np.r_[start,end],np.r_[end,start])),shape=(len(pts),len(pts))).tocsr()
    tree = cKDTree(pts)
    count = {"cortex":48,"cerebellum":11,"stem":5}[name]
    # Choose farthest samples to prevent all branches accumulating in the same fold.
    candidates = np.flatnonzero((np.abs(pts[:,0]) > (0.18 if name=="cortex" else 0.03)))
    first = int(rng.choice(candidates))
    anchors = [first]
    distances = np.linalg.norm(pts[candidates]-pts[first],axis=1)
    for _ in range(count-1):
        anchor = int(candidates[np.argmax(distances)])
        anchors.append(anchor)
        distances = np.minimum(distances,np.linalg.norm(pts[candidates]-pts[anchor],axis=1))
    segments = [set(),set()]
    for i,a in enumerate(anchors):
        max_radius = {"cortex":0.66,"cerebellum":0.32,"stem":0.26}[name]
        local = np.array(tree.query_ball_point(pts[a],max_radius))
        filtered = local[np.linalg.norm(pts[local]-pts[a],axis=1)>max_radius*0.32]
        if not len(filtered): continue
        dist,pred = dijkstra(network,directed=False,indices=a,return_predecessors=True,limit=max_radius*3.5)
        filtered = filtered[np.isfinite(dist[filtered])]
        if not len(filtered):continue
        chosen = rng.choice(filtered,min(len(filtered),22 if name=="cortex" else 13),replace=False)
        for j,b in enumerate(chosen):
            v=int(b)
            while v!=a and pred[v]>=0:
                p=int(pred[v])
                segments[(i+j//6)%2].add(tuple(sorted((v,p))))
                v=p
    packed=[]
    for color, edges in enumerate(segments):
        for a,b in sorted(edges):packed.extend([a,b,color])
    save(f"{name}-filaments.bin.gz", np.array(packed,dtype="<u4").tobytes())
    print(name, "vertices", len(pts), "triangles", len(triangles), "segments",len(packed)//3)
print("source sha256:",hashlib.sha256(raw).hexdigest())
