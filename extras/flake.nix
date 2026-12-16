{
  description = "Optional Ask providers for Scaffold workers";

  inputs.ask.url = "github:roshbhatia/ask";

  outputs = { ask, ... }: {
    packages = builtins.mapAttrs (_: packages:
      { inherit (packages) ask; } // packages.extras.providers
    ) ask.packages;
  };
}
