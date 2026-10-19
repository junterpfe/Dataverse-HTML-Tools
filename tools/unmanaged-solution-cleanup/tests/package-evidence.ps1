Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\..'))
$packages = @(
    'packages\unmanaged-solution-cleanup\UnmanagedSolutionCleanupSolution.zip',
    'packages\unmanaged-solution-cleanup\UnmanagedSolutionCleanupSolution_managed.zip',
    'packages\dataverse-html-tools-suite\DataverseHTMLToolsSuite.zip',
    'packages\dataverse-html-tools-suite\DataverseHTMLToolsSuite_managed.zip'
)
$result = foreach ($package in $packages) {
    $zip = [IO.Compression.ZipFile]::OpenRead((Join-Path $root $package))
    try {
        $entries = @($zip.Entries | Where-Object { $_.FullName -cmatch '^WebResources/dht_UnmanagedSolutionCleanuphtml' })
        if ($entries.Count -ne 1) { throw "Expected exactly one cleanup web resource in $package" }
        $stream = $entries[0].Open()
        $sha = [Security.Cryptography.SHA256]::Create()
        try { $hash = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '').ToLowerInvariant() }
        finally { $stream.Dispose(); $sha.Dispose() }
        $manifest = $zip.GetEntry('solution.xml')
        if ($null -eq $manifest) { throw "Missing solution manifest in $package" }
        $reader = [IO.StreamReader]::new($manifest.Open())
        try { [xml]$xml = $reader.ReadToEnd() } finally { $reader.Dispose() }
        [pscustomobject]@{
            package = $package
            resourceHash = $hash
            version = [string]$xml.ImportExportXml.SolutionManifest.Version
            managed = [string]$xml.ImportExportXml.SolutionManifest.Managed
        }
    } finally { $zip.Dispose() }
}
$result | ConvertTo-Json -Compress
