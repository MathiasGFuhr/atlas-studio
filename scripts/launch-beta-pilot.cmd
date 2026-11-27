@echo off
setlocal
set "ELECTRON_RUN_AS_NODE="
set "ATLAS_USER_DATA_DIR=C:\Projetos\AtlasStudio-Piloto\user-data"
set "ATLAS_AUTHENTICATED_USER_ID=user_mathias_authenticated"
cd /d "C:\Projetos\AtlasStudio"
start "" "C:\Projetos\AtlasStudio\node_modules\electron\dist\electron.exe" .
