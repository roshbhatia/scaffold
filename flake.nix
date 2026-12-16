{
  description = "Durable agent workflows";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/4533d9293756b63904b7238acb84ac8fe4c8c2c4";

  outputs = { self, nixpkgs, ... }:
    let
      systems = [ "aarch64-darwin" "x86_64-darwin" "aarch64-linux" "x86_64-linux" ];
      each = nixpkgs.lib.genAttrs systems;
    in {
      packages = each (system: let
        pkgs = nixpkgs.legacyPackages.${system};
        dashboard = pkgs.buildNpmPackage {
          pname = "scaffold-tui";
          version = "0.1.0";
          src = ./tui;
          npmDeps = pkgs.importNpmLock { npmRoot = ./tui; };
          npmConfigHook = pkgs.importNpmLock.npmConfigHook;
          dontNpmBuild = true;
          installPhase = ''
            mkdir -p "$out"
            cp -r dashboard.mjs node_modules "$out/"
          '';
        };
      in {
        default = pkgs.buildNpmPackage {
          pname = "scaffold";
          version = (builtins.fromJSON (builtins.readFile ./package.json)).version;
          src = ./.;
          nodejs = pkgs.nodejs_22;
          npmDeps = pkgs.importNpmLock { npmRoot = ./.; };
          npmConfigHook = pkgs.importNpmLock.npmConfigHook;
          nativeBuildInputs = [ pkgs.makeBinaryWrapper ];
          installPhase = ''
            runHook preInstall
            mkdir -p "$out/lib/scaffold" "$out/bin" "$out/share/scaffold"
            cp -r skills "$out/share/scaffold/"
            ln -s ${dashboard} "$out/lib/scaffold/tui"
            # The SDK adapter and interactive forks use the worker's codex on PATH.
            rm -rf node_modules/@openai/codex node_modules/@openai/codex-{darwin,linux,win32}-* node_modules/.bin/codex
            cp -r dist examples workflows node_modules "$out/lib/scaffold/"
            cp ${./package.json} "$out/lib/scaffold/package.json"
            cp ${./package-lock.json} "$out/lib/scaffold/package-lock.json"
            makeBinaryWrapper ${pkgs.nodejs_22}/bin/node "$out/bin/scaffold" \
              --add-flags "$out/lib/scaffold/dist/cli.js" \
              --prefix PATH : ${pkgs.lib.makeBinPath [ pkgs.git pkgs.temporal-cli pkgs.bun ]}
            runHook postInstall
          '';
          meta.mainProgram = "scaffold";
        };
      });
      checks = each (system: {
        model = nixpkgs.legacyPackages.${system}.callPackage ./verification/check.nix {};
      });
      devShells = each (system: let pkgs = nixpkgs.legacyPackages.${system}; in {
        default = pkgs.mkShell { packages = [ pkgs.nodejs_22 pkgs.temporal-cli pkgs.tlaplus pkgs.bun ]; };
      });
    };
}
