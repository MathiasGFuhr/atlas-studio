# Anatomical visual scaffold

Cortex, cerebellum and brain stem derived from the MRI-based CC0 brain-atlas.glb
in [StarKnightt/brain-explorer](https://github.com/StarKnightt/brain-explorer/tree/d778b990dac88c2442ae67b83134537c0883db17),
commit d778b990dac88c2442ae67b83134537c0883db17. Source SHA-256:
ce761741d866e32d7a5b7638f4cacd5ec03e2b582e72c8218aba483ac28125e8.
See the upstream [third-party notices](https://github.com/StarKnightt/brain-explorer/blob/d778b990dac88c2442ae67b83134537c0883db17/THIRD_PARTY_NOTICES.md)
and [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
Underlying MRI dataset: OpenNeuro ds006128, version 1.0.11.

Geometry is normalized and quantized, with original triangle indices preserved.
Rebuild with scripts/neural/prepare-brain-anatomy.py (NumPy and SciPy are build-time
only). Cortex gzip streams are split into consecutive byte chunks to facilitate
distribution; they are joined before inflation. Decorative fibers, material,
lighting and the Atlas UI are original artistic visualization, not medical
data, learned memories, or anatomically mapped axons. Real learned nodes and
links are read separately from the owner-scoped Neural graph. All geometry
is bundled locally; no API key, network request, or AI call is required.
