# Atlas LipSync QC — instalação reproduzível

Nada daqui é baixado automaticamente pelo Atlas. Pesos e ambientes ficam FORA do Git e fora do instalador
(`%USERPROFILE%\.atlas-studio\lipsync-qc`, ou `ATLAS_LIPSYNC_QC_HOME`). Licenças e hashes: `models.lock.json`.

Não instale em `%LOCALAPPDATA%` a partir de um terminal de app empacotado (ex.: Claude desktop): o Windows grava no
armazenamento virtual do pacote e o Atlas aberto normalmente não enxerga os arquivos (avaliador "não instalado").
O Atlas ainda procura em `%LOCALAPPDATA%\AtlasStudio\lipsync-qc` como alternativa.

```powershell
$QC = "$env:USERPROFILE\.atlas-studio\lipsync-qc"
New-Item -ItemType Directory -Force "$QC\models","$QC\source" | Out-Null
# 1) Runtime (Python 3.12)
py -3.12 -m venv "$QC\venv"
& "$QC\venv\Scripts\python.exe" -m pip install -r requirements-runtime.txt
# 2) Modelos (conferir SHA-256 com models.lock.json)
curl.exe -L -o "$QC\models\face_landmarker.task" https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task
curl.exe -L -o "$QC\source\stable_syncnet.pt" https://huggingface.co/ByteDance/LatentSync-1.6/resolve/main/stable_syncnet.pt
# 3) Conversão única para ONNX em ambiente descartável de caminho curto
py -3.12 -m venv C:\atlas-qc-convert\cv
C:\atlas-qc-convert\cv\Scripts\python.exe -m pip install -r requirements-convert.txt
C:\atlas-qc-convert\cv\Scripts\python.exe -I convert_stable_syncnet.py "$QC\source\stable_syncnet.pt" "$QC\models"
```

Arquivos: `atlas_lipsync_qc.py` (worker de medição), `convert_stable_syncnet.py` (conversão), `calibrate.py`
(variantes sintéticas para calibração). Classificação e limiares: `src/shared/aiStudio/lipSyncQc.ts`.
Documentação e resultados: `docs/ATLAS_LIPSYNC_QC.md`, `docs/lipsync-qc-calibration-v1.json`.
