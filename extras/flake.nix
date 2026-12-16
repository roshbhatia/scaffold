{
  description = "Optional providers for Scaffold workers";

  inputs.ask.url = "github:roshbhatia/ask";

  outputs = { ask, ... }: {
    packages = builtins.mapAttrs (system: packages:
      {
        inherit (packages) ask;
        agents-session = ask.inputs.nixpkgs.legacyPackages.${system}.callPackage ./agents-session {};
      } // packages.extras.providers
    ) ask.packages;
  };
}
