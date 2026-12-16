{ writeShellScriptBin }:
writeShellScriptBin "scaffold-open-session" ''
  exec agents resume "$1"
''
