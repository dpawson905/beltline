using UnrealBuildTool;

public class ModularGlass : ModuleRules
{
	public ModularGlass(ReadOnlyTargetRules Target) : base(Target)
	{
		CppStandard = CppStandardVersion.Cpp20;
		DefaultBuildSettings = BuildSettingsVersion.Latest;
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
		bLegacyPublicIncludePaths = false;

		PublicDependencyModuleNames.AddRange(new string[] { "Core", "CoreUObject", "Engine" });
		PrivateDependencyModuleNames.AddRange(new string[] { "SML", "FactoryGame", "AbstractInstance", "MeshDescription", "StaticMeshDescription", "PhysicsCore", "NetCore" });
	}
}
