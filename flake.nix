{
  description = "Development tools for durable agent workflows";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/4533d9293756b63904b7238acb84ac8fe4c8c2c4";

  outputs = { nixpkgs, ... }:
    let
      systems = [ "aarch64-darwin" "x86_64-darwin" "aarch64-linux" "x86_64-linux" ];
    in {
      checks = nixpkgs.lib.genAttrs systems (system: {
        model = nixpkgs.legacyPackages.${system}.callPackage ./verification/check.nix {};
      });

      devShells = nixpkgs.lib.genAttrs systems (system:
        let pkgs = nixpkgs.legacyPackages.${system};
        in {
          default = pkgs.mkShell {
            packages = [ pkgs.nodejs_22 pkgs.temporal-cli pkgs.tlaplus ];
          };
        });
    };
}
