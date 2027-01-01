#pragma once

#include "CoreMinimal.h"
#include "Buildables/FGBuildable.h"
#include "BeltlineCurvedGlass.generated.h"

/**
 * A glass wall on a curve. The mesh is made in the game from these numbers, so one part fits any building.
 * The actor stands at the foot of the wall, in the middle of the arc, and faces away from the centre of the curve.
 */
UCLASS(NotBlueprintable)
class ABeltlineCurvedGlass : public AFGBuildable
{
	GENERATED_BODY()
public:
	ABeltlineCurvedGlass();

	virtual void BeginPlay() override;
	virtual void GetLifetimeReplicatedProps(TArray<FLifetimeProperty>& OutLifetimeProps) const override;
	virtual void GetDismantleRefund_Implementation(TArray<FInventoryStack>& out_refund, bool noBuildCostEnabled) const override {}

	/** Radius and height in cm, and the angle the wall covers in degrees. */
	UPROPERTY(SaveGame, ReplicatedUsing = OnRep_Shape)
	float Radius = 3200;
	UPROPERTY(SaveGame, ReplicatedUsing = OnRep_Shape)
	float Angle = 90;
	UPROPERTY(SaveGame, ReplicatedUsing = OnRep_Shape)
	float Height = 400;
	/** Game materials, by path. */
	UPROPERTY(SaveGame, ReplicatedUsing = OnRep_Shape)
	FString GlassMaterial;
	UPROPERTY(SaveGame, ReplicatedUsing = OnRep_Shape)
	FString FrameMaterial;

	void Rebuild();

private:
	UFUNCTION()
	void OnRep_Shape();

	UPROPERTY()
	TObjectPtr<class UStaticMeshComponent> Wall;
};
