@echo off
setlocal
cd /d "%~dp0.."

if not defined VCPKG_ROOT (
    echo VCPKG_ROOT is not set. Set it to your vcpkg installation directory.
    exit /b 1
)
if not exist ".env" (
    echo .env is missing. Copy .env.example to .env and configure it first.
    exit /b 1
)

for /f "usebackq eol=# tokens=1,* delims==" %%A in (".env") do set "%%A=%%B"
set "PATH=%VCPKG_ROOT%\installed\x64-windows\bin;%PATH%"

set "BACKEND_EXE=out\build\windows-msvc\Debug\cpp_rest_example.exe"
if not exist "%BACKEND_EXE%" (
    echo Backend executable not found. Configure and build with the windows-msvc preset first.
    exit /b 1
)

"%BACKEND_EXE%"
