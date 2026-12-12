[CmdletBinding()]
param(
    [ValidateSet('Debug', 'Release')]
    [string]$Configuration = 'Debug',

    [string]$VcpkgRoot = $env:VCPKG_ROOT,

    [int]$Port = 0,

    [switch]$BuildOnly,

    [switch]$RunTests
)

$ErrorActionPreference = 'Stop'

function Invoke-CheckedCommand {
    param(
        [Parameter(Mandatory = $true)]
        [string]$FilePath,

        [Parameter(Mandatory = $true)]
        [AllowEmptyCollection()]
        [string[]]$ArgumentList,

        [Parameter(Mandatory = $true)]
        [string]$Description
    )

    & $FilePath @ArgumentList
    if ($LASTEXITCODE -ne 0) {
        throw "$Description failed with exit code $LASTEXITCODE."
    }
}

function New-VisualStudioProject {
    param(
        [Parameter(Mandatory = $true)]
        [string]$ProjectGuid,

        [Parameter(Mandatory = $true)]
        [string]$TargetName,

        [Parameter(Mandatory = $true)]
        [string[]]$SourceFiles,

        [switch]$LinkRabbitMq
    )

    if ($LinkRabbitMq) {
        $debugLibraries = 'opencv_core4d.lib;opencv_imgproc4d.lib;opencv_imgcodecs4d.lib;rabbitmq.4.lib;Ws2_32.lib;%(AdditionalDependencies)'
        $releaseLibraries = 'opencv_core4.lib;opencv_imgproc4.lib;opencv_imgcodecs4.lib;rabbitmq.4.lib;Ws2_32.lib;%(AdditionalDependencies)'
    }
    else {
        $debugLibraries = 'opencv_core4d.lib;opencv_imgproc4d.lib;opencv_imgcodecs4d.lib;Ws2_32.lib;%(AdditionalDependencies)'
        $releaseLibraries = 'opencv_core4.lib;opencv_imgproc4.lib;opencv_imgcodecs4.lib;Ws2_32.lib;%(AdditionalDependencies)'
    }

    $compileItems = ($SourceFiles | ForEach-Object {
        '    <ClCompile Include="{0}" />' -f $_
    }) -join "`r`n"

    $project = @'
<?xml version="1.0" encoding="utf-8"?>
<Project DefaultTargets="Build" xmlns="http://schemas.microsoft.com/developer/msbuild/2003">
  <ItemGroup Label="ProjectConfigurations">
    <ProjectConfiguration Include="Debug|x64">
      <Configuration>Debug</Configuration>
      <Platform>x64</Platform>
    </ProjectConfiguration>
    <ProjectConfiguration Include="Release|x64">
      <Configuration>Release</Configuration>
      <Platform>x64</Platform>
    </ProjectConfiguration>
  </ItemGroup>
  <PropertyGroup Label="Globals">
    <VCProjectVersion>17.0</VCProjectVersion>
    <ProjectGuid>__PROJECT_GUID__</ProjectGuid>
    <Keyword>Win32Proj</Keyword>
    <RootNamespace>CppImageProcessing</RootNamespace>
  </PropertyGroup>
  <Import Project="$(VCTargetsPath)\Microsoft.Cpp.Default.props" />
  <PropertyGroup Condition="'$(Configuration)|$(Platform)'=='Debug|x64'" Label="Configuration">
    <ConfigurationType>Application</ConfigurationType>
    <UseDebugLibraries>true</UseDebugLibraries>
    <PlatformToolset>v143</PlatformToolset>
    <CharacterSet>Unicode</CharacterSet>
  </PropertyGroup>
  <PropertyGroup Condition="'$(Configuration)|$(Platform)'=='Release|x64'" Label="Configuration">
    <ConfigurationType>Application</ConfigurationType>
    <UseDebugLibraries>false</UseDebugLibraries>
    <PlatformToolset>v143</PlatformToolset>
    <WholeProgramOptimization>true</WholeProgramOptimization>
    <CharacterSet>Unicode</CharacterSet>
  </PropertyGroup>
  <Import Project="$(VCTargetsPath)\Microsoft.Cpp.props" />
  <PropertyGroup>
    <OutDir>$(ProjectDir)bin\$(Configuration)\</OutDir>
    <IntDir>$(ProjectDir)obj\$(ProjectName)\$(Configuration)\</IntDir>
    <TargetName>__TARGET_NAME__</TargetName>
    <LocalDebuggerWorkingDirectory>$(ProjectDir)..\..</LocalDebuggerWorkingDirectory>
    <LocalDebuggerEnvironment>PATH=$(ProjectDir)vcpkg_installed\x64-windows\debug\bin;$(PATH)
HTTP_PORT=8080
FRONTEND_ORIGIN=http://localhost:5173
AMQP_HOST=localhost
AMQP_PORT=5672
AMQP_USER=guest
AMQP_PASSWORD=guest
AMQP_VHOST=/
AMQP_EXCHANGE=amq.topic</LocalDebuggerEnvironment>
    <LocalDebuggerMergeEnvironment>true</LocalDebuggerMergeEnvironment>
  </PropertyGroup>
  <ItemDefinitionGroup Condition="'$(Configuration)|$(Platform)'=='Debug|x64'">
    <ClCompile>
      <WarningLevel>Level3</WarningLevel>
      <SDLCheck>true</SDLCheck>
      <ConformanceMode>true</ConformanceMode>
      <LanguageStandard>stdcpp20</LanguageStandard>
      <RuntimeLibrary>MultiThreadedDebugDLL</RuntimeLibrary>
      <PreprocessorDefinitions>_DEBUG;_CONSOLE;NOMINMAX;WIN32_LEAN_AND_MEAN;_CRT_SECURE_NO_WARNINGS;%(PreprocessorDefinitions)</PreprocessorDefinitions>
      <AdditionalIncludeDirectories>$(ProjectDir)..\..\backend\include;$(ProjectDir)..\..\cpp-httplib;$(ProjectDir)vcpkg_installed\x64-windows\include;$(ProjectDir)vcpkg_installed\x64-windows\include\opencv4;%(AdditionalIncludeDirectories)</AdditionalIncludeDirectories>
      <AdditionalOptions>/utf-8 %(AdditionalOptions)</AdditionalOptions>
    </ClCompile>
    <Link>
      <SubSystem>Console</SubSystem>
      <GenerateDebugInformation>true</GenerateDebugInformation>
      <AdditionalLibraryDirectories>$(ProjectDir)vcpkg_installed\x64-windows\debug\lib;$(ProjectDir)vcpkg_installed\x64-windows\lib;%(AdditionalLibraryDirectories)</AdditionalLibraryDirectories>
      <AdditionalDependencies>__DEBUG_LIBRARIES__</AdditionalDependencies>
    </Link>
  </ItemDefinitionGroup>
  <ItemDefinitionGroup Condition="'$(Configuration)|$(Platform)'=='Release|x64'">
    <ClCompile>
      <WarningLevel>Level3</WarningLevel>
      <SDLCheck>true</SDLCheck>
      <ConformanceMode>true</ConformanceMode>
      <LanguageStandard>stdcpp20</LanguageStandard>
      <RuntimeLibrary>MultiThreadedDLL</RuntimeLibrary>
      <FunctionLevelLinking>true</FunctionLevelLinking>
      <IntrinsicFunctions>true</IntrinsicFunctions>
      <PreprocessorDefinitions>NDEBUG;_CONSOLE;NOMINMAX;WIN32_LEAN_AND_MEAN;_CRT_SECURE_NO_WARNINGS;%(PreprocessorDefinitions)</PreprocessorDefinitions>
      <AdditionalIncludeDirectories>$(ProjectDir)..\..\backend\include;$(ProjectDir)..\..\cpp-httplib;$(ProjectDir)vcpkg_installed\x64-windows\include;$(ProjectDir)vcpkg_installed\x64-windows\include\opencv4;%(AdditionalIncludeDirectories)</AdditionalIncludeDirectories>
      <AdditionalOptions>/utf-8 %(AdditionalOptions)</AdditionalOptions>
    </ClCompile>
    <Link>
      <SubSystem>Console</SubSystem>
      <GenerateDebugInformation>true</GenerateDebugInformation>
      <EnableCOMDATFolding>true</EnableCOMDATFolding>
      <OptimizeReferences>true</OptimizeReferences>
      <AdditionalLibraryDirectories>$(ProjectDir)vcpkg_installed\x64-windows\lib;%(AdditionalLibraryDirectories)</AdditionalLibraryDirectories>
      <AdditionalDependencies>__RELEASE_LIBRARIES__</AdditionalDependencies>
    </Link>
  </ItemDefinitionGroup>
  <ItemGroup>
__COMPILE_ITEMS__
  </ItemGroup>
  <Import Project="$(VCTargetsPath)\Microsoft.Cpp.targets" />
</Project>
'@

    $project = $project.Replace('__PROJECT_GUID__', $ProjectGuid)
    $project = $project.Replace('__TARGET_NAME__', $TargetName)
    $project = $project.Replace('__DEBUG_LIBRARIES__', $debugLibraries)
    $project = $project.Replace('__RELEASE_LIBRARIES__', $releaseLibraries)
    $project = $project.Replace('__COMPILE_ITEMS__', $compileItems)
    return $project
}

if ($RunTests -and $Configuration -ne 'Debug') {
    throw 'The C++ tests use assert; run them with -Configuration Debug.'
}
if ($Port -lt 0 -or $Port -gt 65535) {
    throw 'Port must be 0 (use .env) or a TCP port from 1 to 65535.'
}

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$httplibHeader = Join-Path $repoRoot 'cpp-httplib\httplib.h'
if (-not (Test-Path $httplibHeader)) {
    throw 'The cpp-httplib submodule is missing. Run: git submodule update --init cpp-httplib'
}

if ([string]::IsNullOrWhiteSpace($VcpkgRoot)) {
    $localVcpkg = Join-Path $repoRoot 'devvcpkg'
    if (Test-Path (Join-Path $localVcpkg 'vcpkg.exe')) {
        $VcpkgRoot = $localVcpkg
    }
    elseif (Test-Path 'C:\dev\vcpkg\vcpkg.exe') {
        $VcpkgRoot = 'C:\dev\vcpkg'
    }
    else {
        throw 'vcpkg was not found. Set VCPKG_ROOT or pass -VcpkgRoot with a bootstrapped vcpkg directory.'
    }
}
$vcpkgExecutable = Join-Path $VcpkgRoot 'vcpkg.exe'
if (-not (Test-Path $vcpkgExecutable)) {
    throw "vcpkg.exe was not found under '$VcpkgRoot'. Run bootstrap-vcpkg.bat in that directory first."
}

$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
if (-not (Test-Path $vswhere)) {
    throw 'Visual Studio Installer was not found. Install Visual Studio 2022 with the Desktop development with C++ workload.'
}
$vsInstallPath = (& $vswhere -latest -products '*' -version '[17.0,18.0)' `
    -requires Microsoft.Component.MSBuild Microsoft.VisualStudio.Component.VC.Tools.x86.x64 `
    -property installationPath |
    Select-Object -First 1)
if ([string]::IsNullOrWhiteSpace($vsInstallPath)) {
    throw 'Visual Studio MSBuild was not found. Install Visual Studio 2022 with the Desktop development with C++ workload.'
}
$msbuild = Join-Path $vsInstallPath 'MSBuild\Current\Bin\MSBuild.exe'
if (-not (Test-Path $msbuild)) {
    throw "MSBuild.exe was not found at '$msbuild'."
}
$env:VCPKG_VISUAL_STUDIO_PATH = $vsInstallPath
$env:VCPKG_PLATFORM_TOOLSET = 'v143'

$outputDirectory = Join-Path $repoRoot 'out\visual-studio'
$manifestDirectory = Join-Path $outputDirectory 'dependency-manifest'
$installedDirectory = Join-Path $outputDirectory 'vcpkg_installed'
New-Item -ItemType Directory -Path $manifestDirectory -Force | Out-Null
New-Item -ItemType Directory -Path $installedDirectory -Force | Out-Null

$rootManifest = Get-Content (Join-Path $repoRoot 'vcpkg.json') -Raw | ConvertFrom-Json
if ([string]::IsNullOrWhiteSpace($rootManifest.'builtin-baseline')) {
    throw 'vcpkg.json must define builtin-baseline for reproducible Visual Studio dependencies.'
}
$dependencyManifest = [ordered]@{
    name = 'cpp-imageprocessing-poc-visual-studio'
    'version-string' = '0.1.0'
    'builtin-baseline' = $rootManifest.'builtin-baseline'
    dependencies = @(
        'nlohmann-json',
        'openssl',
        @{
            name = 'opencv4'
            'default-features' = $false
            features = @('jpeg', 'png')
        },
        @{
            name = 'librabbitmq'
            features = @('ssl')
        }
    )
}
$manifestPath = Join-Path $manifestDirectory 'vcpkg.json'
$dependencyManifest | ConvertTo-Json -Depth 10 | Set-Content -Path $manifestPath -Encoding UTF8

Write-Host 'Installing native dependencies with vcpkg for x64-windows...'
Invoke-CheckedCommand -FilePath $vcpkgExecutable -ArgumentList @(
    'install',
    '--triplet=x64-windows',
    "--x-manifest-root=$manifestDirectory",
    "--x-install-root=$installedDirectory"
) -Description 'vcpkg dependency installation'

$backendSources = @(
    '..\..\backend\src\http_server.cpp',
    '..\..\backend\src\image_service.cpp',
    '..\..\backend\src\main.cpp',
    '..\..\backend\src\rabbit_event_publisher.cpp',
    '..\..\backend\src\render_service.cpp',
    '..\..\backend\src\websocket_image_stream.cpp'
)
$testSources = @(
    '..\..\backend\src\image_service.cpp',
    '..\..\backend\src\render_service.cpp',
    '..\..\backend\tests\image_service_tests.cpp'
)

$backendProjectPath = Join-Path $outputDirectory 'CppImageEditor.vcxproj'
$testsProjectPath = Join-Path $outputDirectory 'ImageServiceTests.vcxproj'
$solutionPath = Join-Path $outputDirectory 'CppImageEditor.sln'
New-VisualStudioProject -ProjectGuid '{A76B37BB-3C60-4E9D-9AE3-4B743FC1D516}' `
    -TargetName 'cpp_rest_example' -SourceFiles $backendSources -LinkRabbitMq |
    Set-Content -Path $backendProjectPath -Encoding UTF8
New-VisualStudioProject -ProjectGuid '{FF1BDBA3-CB68-4A69-900B-41B11F715DD9}' `
    -TargetName 'image_service_tests' -SourceFiles $testSources |
    Set-Content -Path $testsProjectPath -Encoding UTF8

$solution = @'
Microsoft Visual Studio Solution File, Format Version 12.00
# Visual Studio Version 17
VisualStudioVersion = 17.0.31903.59
MinimumVisualStudioVersion = 10.0.40219.1
Project("{BC8A1FFA-BEE3-4634-8014-F334798102B3}") = "CppImageEditor", "CppImageEditor.vcxproj", "{A76B37BB-3C60-4E9D-9AE3-4B743FC1D516}"
EndProject
Project("{BC8A1FFA-BEE3-4634-8014-F334798102B3}") = "ImageServiceTests", "ImageServiceTests.vcxproj", "{FF1BDBA3-CB68-4A69-900B-41B11F715DD9}"
EndProject
Global
    GlobalSection(SolutionConfigurationPlatforms) = preSolution
        Debug|x64 = Debug|x64
        Release|x64 = Release|x64
    EndGlobalSection
    GlobalSection(ProjectConfigurationPlatforms) = postSolution
        {A76B37BB-3C60-4E9D-9AE3-4B743FC1D516}.Debug|x64.ActiveCfg = Debug|x64
        {A76B37BB-3C60-4E9D-9AE3-4B743FC1D516}.Debug|x64.Build.0 = Debug|x64
        {A76B37BB-3C60-4E9D-9AE3-4B743FC1D516}.Release|x64.ActiveCfg = Release|x64
        {A76B37BB-3C60-4E9D-9AE3-4B743FC1D516}.Release|x64.Build.0 = Release|x64
        {FF1BDBA3-CB68-4A69-900B-41B11F715DD9}.Debug|x64.ActiveCfg = Debug|x64
        {FF1BDBA3-CB68-4A69-900B-41B11F715DD9}.Debug|x64.Build.0 = Debug|x64
        {FF1BDBA3-CB68-4A69-900B-41B11F715DD9}.Release|x64.ActiveCfg = Release|x64
        {FF1BDBA3-CB68-4A69-900B-41B11F715DD9}.Release|x64.Build.0 = Release|x64
    EndGlobalSection
EndGlobal
'@
$solution | Set-Content -Path $solutionPath -Encoding UTF8

Write-Host "Generated Visual Studio solution: $solutionPath"
Invoke-CheckedCommand -FilePath $msbuild -ArgumentList @(
    $solutionPath,
    '/m',
    '/verbosity:minimal',
    "/property:Configuration=$Configuration",
    '/property:Platform=x64'
) -Description 'Visual Studio solution build'

$dependencyBinDirectories = @(
    (Join-Path $installedDirectory 'x64-windows\bin'),
    (Join-Path $installedDirectory 'x64-windows\debug\bin')
) | Where-Object { Test-Path $_ }
if ($dependencyBinDirectories.Count -gt 0) {
    $env:PATH = ($dependencyBinDirectories -join ';') + ';' + $env:PATH
}

$testExecutable = Join-Path $outputDirectory "bin\$Configuration\image_service_tests.exe"
if ($RunTests) {
    Write-Host 'Running image_service_tests...'
    Invoke-CheckedCommand -FilePath $testExecutable -ArgumentList @() -Description 'C++ unit tests'
}

if ($BuildOnly) {
    Write-Host "Build complete. Open '$solutionPath' in Visual Studio to debug with F5."
    return
}

$environmentFile = Join-Path $repoRoot '.env'
if (-not (Test-Path $environmentFile)) {
    Copy-Item (Join-Path $repoRoot '.env.example') $environmentFile
    Write-Host 'Created .env from .env.example.'
}
foreach ($line in Get-Content $environmentFile) {
    $trimmedLine = $line.Trim()
    if (-not $trimmedLine -or $trimmedLine.StartsWith('#')) {
        continue
    }
    $separator = $trimmedLine.IndexOf('=')
    if ($separator -lt 1) {
        continue
    }
    $name = $trimmedLine.Substring(0, $separator).Trim()
    $value = $trimmedLine.Substring($separator + 1).Trim()
    if ($value.Length -ge 2 -and
        (($value.StartsWith('"') -and $value.EndsWith('"')) -or
         ($value.StartsWith("'") -and $value.EndsWith("'")))) {
        $value = $value.Substring(1, $value.Length - 2)
    }
    if ($name -match '^[A-Za-z_][A-Za-z0-9_]*$') {
        [Environment]::SetEnvironmentVariable($name, $value, 'Process')
    }
}
if ($Port -gt 0) {
    $env:HTTP_PORT = $Port.ToString()
}
if ([string]::IsNullOrWhiteSpace($env:HTTP_PORT)) {
    $env:HTTP_PORT = '8080'
}

$backendExecutable = Join-Path $outputDirectory "bin\$Configuration\cpp_rest_example.exe"
Write-Host "Starting backend at http://localhost:$($env:HTTP_PORT). Press Ctrl+C to stop."
& $backendExecutable
if ($LASTEXITCODE -ne 0) {
    throw "Backend exited with code $LASTEXITCODE."
}
