#pragma once

#include "CoreMinimal.h"
#include "Buildables/FGBuildable.h"
#include "GlassPane.generated.h"

/**
 * One pane of the glass set, flat or on a curve. The mesh is made in the game from these numbers, so all
 * panes share the same frame, bars and glass. The actor stands at the foot, in the middle, and faces out.
 * The paint tool's first color is the frame and its second color is the glass.
 */
UCLASS(Abstract)
class AGlassPane : public AFGBuildable
{
	GENERATED_BODY()
public:
	AGlassPane();

	virtual void BeginPlay() override;
	virtual void GetLifetimeReplicatedProps(TArray<FLifetimeProperty>& OutLifetimeProps) const override;

	/** All in cm. A radius of 0 is a flat pane. Length is measured along the curve. */
	UPROPERTY(SaveGame, ReplicatedUsing = OnRep_Shape)
	float Length = 800;
	UPROPERTY(SaveGame, ReplicatedUsing = OnRep_Shape)
	float Height = 400;
	UPROPERTY(SaveGame, ReplicatedUsing = OnRep_Shape)
	float Radius = 0;

private:
	void Rebuild();
	UFUNCTION()
	void OnRep_Shape();

	UPROPERTY()
	TObjectPtr<class UStaticMeshComponent> Wall;
	UPROPERTY()
	TObjectPtr<class UMaterialInterface> GlassMaterial;
	UPROPERTY()
	TObjectPtr<class UMaterialInterface> FrameMaterial;
};

UCLASS()
class ABuild_GlassFlat : public AGlassPane
{
	GENERATED_BODY()
};

/** A third of a quarter turn with a radius of 16 m, like our round corners. */
UCLASS()
class ABuild_GlassCurved : public AGlassPane
{
	GENERATED_BODY()
public:
	ABuild_GlassCurved();
};
