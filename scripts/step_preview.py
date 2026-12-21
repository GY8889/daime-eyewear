"""Convert an archived STEP product into a tessellated, millimetre-derived preview."""
import json
from pathlib import Path
import sys

from OCP.BRep import BRep_Tool
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.IFSelect import IFSelect_RetDone
from OCP.STEPControl import STEPControl_Reader
from OCP.TopAbs import TopAbs_FACE, TopAbs_REVERSED
from OCP.TopExp import TopExp_Explorer
from OCP.TopoDS import TopoDS
from OCP.TopLoc import TopLoc_Location
import numpy as np
import trimesh


def convert(source, destination):
    reader = STEPControl_Reader()
    if reader.ReadFile(str(source)) != IFSelect_RetDone or not reader.TransferRoots():
        raise ValueError("STEP reader could not transfer a model.")
    shape = reader.OneShape()
    # OpenCascade imports STEP to millimetres. This modest chord tolerance is for preview.
    BRepMesh_IncrementalMesh(shape, 0.16, False, 0.35, True)
    explorer = TopExp_Explorer(shape, TopAbs_FACE)
    vertices = []
    indices = []
    while explorer.More():
        face = TopoDS.Face(explorer.Current())
        location = TopLoc_Location()
        mesh = BRep_Tool.Triangulation_s(face, location)
        if mesh:
            offset = len(vertices) - 1
            transform = location.Transformation()
            for index in range(1, mesh.NbNodes() + 1):
                point = mesh.Node(index).Transformed(transform)
                vertices.append((point.X(), point.Y(), point.Z()))
            reverse = face.Orientation() == TopAbs_REVERSED
            for index in range(1, mesh.NbTriangles() + 1):
                a, b, c = mesh.Triangle(index).Get()
                indices.append((a + offset, (c if reverse else b) + offset, (b if reverse else c) + offset))
        explorer.Next()
    if not indices:
        raise ValueError("STEP geometry produced no triangle preview.")

    coordinates = np.asarray(vertices)
    bounds = [coordinates.min(axis=0).tolist(), coordinates.max(axis=0).tolist()]
    shape_mesh = trimesh.Trimesh(vertices=coordinates * 0.001, faces=indices, process=False)
    scene = trimesh.Scene()
    scene.add_geometry(shape_mesh, node_name="STEP preview", geom_name="STEP tessellation")
    destination.write_bytes(trimesh.exchange.gltf.export_glb(scene, include_normals=True))
    return {"triangles": len(indices), "sourceBoundsMm": bounds, "glbUnit": "metre", "byteLength": destination.stat().st_size}


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Usage: python step_preview.py source.step preview.glb")
    print(json.dumps(convert(Path(sys.argv[1]), Path(sys.argv[2]))))

