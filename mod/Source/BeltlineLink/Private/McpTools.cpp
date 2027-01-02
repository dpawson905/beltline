#include "McpTools.h"

#include "Async/Async.h"
#include "HAL/PlatformProcess.h"
#include "Dom/JsonObject.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"

#include "Engine/Engine.h"
#include "Engine/World.h"
#include "Kismet/GameplayStatics.h"
#include "CollisionQueryParams.h"
#include "EngineUtils.h"
#include "Internationalization/Regex.h"
#include "GameFramework/Pawn.h"
#include "GameFramework/PawnMovementComponent.h"
#include "GameFramework/PlayerController.h"

#include "FGCharacterPlayer.h"
#include "FGHealthComponent.h"
#include "Buildables/FGBuildable.h"
#include "Buildables/FGBuildableStorage.h"
#include "Buildables/FGBuildableGeneratorFuel.h"
#include "FGInventoryComponent.h"
#include "FGInventoryLibrary.h"
#include "FGCentralStorageSubsystem.h"
#include "FGPlayerState.h"
#include "FGPlayerController.h"
#include "FGGameState.h"
#include "Resources/FGBuildDescriptor.h"
#include "FGRecipeManager.h"
#include "FGCustomizationRecipe.h"
#include "FGRecipe.h"
#include "ItemAmount.h"
#include "Resources/FGItemDescriptor.h"
#include "Resources/FGBuildDescriptor.h"
#include "Resources/FGResourceDescriptor.h"
#include "Resources/FGResourceNode.h"
#include "Resources/FGPowerShardDescriptor.h"
#include "FGFoliageRemovalSubsystem.h"
#include "FGFoliageResourceUserData.h"
#include "Components/HierarchicalInstancedStaticMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "FGUnlockSubsystem.h"
#include "Buildables/FGBuildableResourceExtractorBase.h"
#include "FGBuildableSubsystem.h" // FNetConstructionID lives here
#include "FGLightweightBuildableSubsystem.h"
#include "FGGamePhaseManager.h"
#include "Buildables/FGBuildableFactory.h"
#include "Buildables/FGBuildableManufacturer.h"
#include "FGFactoryConnectionComponent.h"
#include "FGPipeConnectionComponent.h"
#include "Hologram/FGPipelineHologram.h"
#include "Hologram/FGConveyorAttachmentHologram.h"
#include "Hologram/FGPipelineAttachmentHologram.h"

#include "Hologram/FGHologram.h"
#include "Hologram/FGBuildableHologram.h"
#include "Hologram/FGSplineHologram.h"
#include "Hologram/FGBeamHologram.h"
#include "FGBuildableBeam.h"
#include "BeltlineCurvedGlass.h"
#include "AbstractInstanceManager.h"
#include "Buildables/FGBuildablePassthroughBase.h"
#include "Hologram/FGPassthroughHologram.h"
#include "Buildables/FGBuildableFoundation.h"
#include "Hologram/FGConveyorLiftHologram.h"
#include "Buildables/FGBuildableConveyorLift.h"
#include "Hologram/FGWireHologram.h"
#include "Hologram/FGResourceExtractorHologram.h"
#include "FGConstructDisqualifier.h"

#include <atomic>
#include "Buildables/FGBuildableGenerator.h"
#include "Buildables/FGBuildableWire.h"
#include "Buildables/FGBuildablePowerPole.h"
#include "FGPowerConnectionComponent.h"
#include "FGPowerInfoComponent.h"
#include "UObject/UnrealType.h"
#include "FGRailroadSubsystem.h"
#include "FGRailroadTimeTable.h"
#include "FGTrain.h"
#include "FGTrainStationIdentifier.h"
#include "FGTrainDockingRules.h"
#include "FGLocomotive.h"
#include "FGRailroadVehicle.h"

namespace
{
	UWorld* GetGameWorld()
	{
		if (!GEngine)
		{
			return nullptr;
		}
		for (const FWorldContext& Ctx : GEngine->GetWorldContexts())
		{
			if ((Ctx.WorldType == EWorldType::Game || Ctx.WorldType == EWorldType::PIE) && Ctx.World())
			{
				return Ctx.World();
			}
		}
		return nullptr;
	}

	bool RunOnGameThread(TFunction<void()> Fn, float TimeoutSec = 15.f)
	{
		auto Done = MakeShared<std::atomic<bool>>(false);
		AsyncTask(ENamedThreads::GameThread, [Fn, Done]()
		{
			Fn();
			Done->store(true);
		});
		const double Start = FPlatformTime::Seconds();
		while (!Done->load() && FPlatformTime::Seconds() - Start < TimeoutSec)
		{
			FPlatformProcess::Sleep(0.002f);
		}
		return Done->load();
	}

	TSharedPtr<FJsonObject> ParseArgs(const FString& ArgsJson)
	{
		if (ArgsJson.IsEmpty())
		{
			return MakeShared<FJsonObject>();
		}
		TSharedPtr<FJsonObject> Obj;
		const TSharedRef<TJsonReader<>> Reader = TJsonReaderFactory<>::Create(ArgsJson);
		FJsonSerializer::Deserialize(Reader, Obj);
		return Obj.IsValid() ? Obj : MakeShared<FJsonObject>();
	}

	// ---- tool implementations (run on game thread) ----

	FMcpToolResult ToolGetPlayerState()
	{
		UWorld* World = GetGameWorld();
		if (!World)
		{
			return {true, TEXT("{\"error\":\"no active game world\"}")};
		}
		FString Result;
		RunOnGameThread([&World, &Result]()
		{
			APlayerController* PC = World->GetFirstPlayerController();
			APawn* Pawn = PC ? PC->GetPawn() : nullptr;
			if (!Pawn)
			{
				Result = TEXT("{\"error\":\"no player pawn\"}");
				return;
			}
			const FVector Loc = Pawn->GetActorLocation();
			const FRotator Rot = Pawn->GetActorRotation();
			FString HealthJson = TEXT("null");
			if (AFGCharacterPlayer* Char = Cast<AFGCharacterPlayer>(Pawn))
			{
				if (const UFGHealthComponent* HC = Char->GetHealthComponent())
				{
					HealthJson = FString::Printf(TEXT("%.1f"), HC->GetCurrentHealth());
				}
			}
			const FVector Vel = Pawn->GetVelocity();
			Result = FString::Printf(
				TEXT("{\"positionMeters\":{\"x\":%.2f,\"y\":%.2f,\"z\":%.2f},\"yawDegrees\":%.1f,\"health\":%s,\"velocityCmPerSec\":{\"x\":%.1f,\"y\":%.1f,\"z\":%.1f}}"),
				Loc.X / 100.0, Loc.Y / 100.0, Loc.Z / 100.0, Rot.Yaw, *HealthJson,
				Vel.X, Vel.Y, Vel.Z);
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	FMcpToolResult ToolListBuildables(const TSharedPtr<FJsonObject>& Args)
	{
		int32 MaxCount = 100;
		Args->TryGetNumberField(TEXT("max"), MaxCount);
		MaxCount = FMath::Clamp(MaxCount, 1, 1000);

		UWorld* World = GetGameWorld();
		if (!World)
		{
			return {true, TEXT("{\"error\":\"no active game world\"}")};
		}

		FString Result;
		RunOnGameThread([&World, MaxCount, &Result]()
		{
			TArray<TSharedPtr<FJsonValue>> Items;
			int32 Total = 0;
			for (TActorIterator<AFGBuildable> It(World); It; ++It)
			{
				if (!*It || !IsValid(*It) || (*It)->IsValidLowLevelFast(true) == false) continue;
				++Total;
				if (Items.Num() < MaxCount)
				{
					AFGBuildable* B = *It;
					if (!B || !IsValid(B) || B->IsValidLowLevelFast(true) == false) continue;
					const FVector Loc = B->GetActorLocation();
					TSharedRef<FJsonObject> Item = MakeShared<FJsonObject>();
					Item->SetStringField(TEXT("class"), B->GetClass()->GetName());
					Item->SetNumberField(TEXT("x"), Loc.X / 100.0);
					Item->SetNumberField(TEXT("y"), Loc.Y / 100.0);
					Item->SetNumberField(TEXT("z"), Loc.Z / 100.0);
					Item->SetBoolField(TEXT("hidden"), B->IsHidden());
					Items.Add(MakeShared<FJsonValueObject>(Item));
				}
			}
			TSharedRef<FJsonObject> Root = MakeShared<FJsonObject>();
			Root->SetNumberField(TEXT("totalBuildables"), Total);
			Root->SetArrayField(TEXT("items"), Items);
			FString Out;
			TSharedRef<TJsonWriter<>> Writer = TJsonWriterFactory<>::Create(&Out);
			FJsonSerializer::Serialize(Root, Writer);
			Result = MoveTemp(Out);
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	FString ItemName(TSubclassOf<UFGItemDescriptor> Cls)
	{
		return Cls ? UFGItemDescriptor::GetItemName(Cls).ToString() : FString(TEXT("Unknown"));
	}

	TSharedPtr<FJsonObject> StackToJson(const FInventoryStack& S)
	{
		TSharedRef<FJsonObject> J = MakeShared<FJsonObject>();
		J->SetStringField(TEXT("item"), ItemName(S.Item.GetItemClass()));
		J->SetNumberField(TEXT("count"), S.NumItems);
		return J;
	}

	TArray<TSharedPtr<FJsonValue>> StacksToJson(const TArray<FInventoryStack>& Stacks)
	{
		TArray<TSharedPtr<FJsonValue>> Arr;
		for (const FInventoryStack& S : Stacks)
		{
			if (S.HasItems())
			{
				Arr.Add(MakeShared<FJsonValueObject>(StackToJson(S)));
			}
		}
		return Arr;
	}

	FString LowerUnicode(const FString& S)
	{
		// Shipping builds lowercase only ASCII (ToLower and ESearchCase::IgnoreCase alike);
		// do non-ASCII uppercase (Cyrillic A-Ya / Yo range) by hand, then let ToLower handle the rest.
		FString Out = S;
		for (TCHAR& C : Out)
		{
			if (C >= 0x0410 && C <= 0x042F) { C = static_cast<TCHAR>(C + 0x20); }
			else if (C == 0x0401) { C = 0x0451; }
		}
		return Out.ToLower();
	}

	FString FinishJson(TSharedRef<FJsonObject> Root)
	{
		FString Out;
		const TSharedRef<TJsonWriter<>> W = TJsonWriterFactory<>::Create(&Out);
		FJsonSerializer::Serialize(Root, W);
		return Out;
	}

	FMcpToolResult ToolBuildablesSummary()
	{
		UWorld* World = GetGameWorld();
		if (!World)
		{
			return {true, TEXT("{\"error\":\"no active game world\"}")};
		}
		FString Result;
		RunOnGameThread([&World, &Result]()
		{
			TMap<FString, int32> Counts;
			int32 Total = 0;
			for (TActorIterator<AFGBuildable> It(World); It; ++It)
			{
				if (!*It || !IsValid(*It) || (*It)->IsValidLowLevelFast(true) == false) continue;
				++Total;
				Counts.FindOrAdd((*It)->GetClass()->GetName())++;
			}
			TArray<TPair<FString, int32>> Pairs;
			for (auto& P : Counts)
			{
				Pairs.Add(P);
			}
			Pairs.Sort([](const TPair<FString, int32>& A, const TPair<FString, int32>& B) { return A.Value > B.Value; });
			TArray<TSharedPtr<FJsonValue>> Arr;
			for (const auto& P : Pairs)
			{
				TSharedRef<FJsonObject> J = MakeShared<FJsonObject>();
				J->SetStringField(TEXT("class"), P.Key);
				J->SetNumberField(TEXT("count"), P.Value);
				Arr.Add(MakeShared<FJsonValueObject>(J));
			}
			TSharedRef<FJsonObject> Root = MakeShared<FJsonObject>();
			Root->SetNumberField(TEXT("totalBuildables"), Total);
			Root->SetArrayField(TEXT("byClass"), Arr);
			Result = FinishJson(Root);
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	FMcpToolResult ToolFindBuildables(const TSharedPtr<FJsonObject>& Args)
	{
		FString NameFilter;
		Args->TryGetStringField(TEXT("name"), NameFilter);
		NameFilter = NameFilter.ToLower();
		double NX = 0, NY = 0, NZ = 0;
		const bool bNear = Args->TryGetNumberField(TEXT("near_x"), NX)
			&& Args->TryGetNumberField(TEXT("near_y"), NY)
			&& Args->TryGetNumberField(TEXT("near_z"), NZ);
		double Radius = 100.0;
		Args->TryGetNumberField(TEXT("radius_m"), Radius);
		int32 Limit = 50;
		Args->TryGetNumberField(TEXT("limit"), Limit);
		Limit = FMath::Clamp(Limit, 1, 500);

		UWorld* World = GetGameWorld();
		if (!World)
		{
			return {true, TEXT("{\"error\":\"no active game world\"}")};
		}
		FString Result;
		RunOnGameThread([&World, &NameFilter, bNear, NX, NY, NZ, Radius, Limit, &Result]()
		{
			const FVector Center(NX * 100.0, NY * 100.0, NZ * 100.0);
			TArray<TSharedPtr<FJsonValue>> Items;
			int32 Matches = 0;
			for (TActorIterator<AFGBuildable> It(World); It; ++It)
			{
				if (!*It || !IsValid(*It) || (*It)->IsValidLowLevelFast(true) == false) continue;
				const FString Cls = (*It)->GetClass()->GetName();
				if (!NameFilter.IsEmpty() && !Cls.Contains(NameFilter, ESearchCase::IgnoreCase))
				{
					continue;
				}
				const FVector Loc = (*It)->GetActorLocation();
				if (bNear && FVector::Dist(Loc, Center) > Radius * 100.0)
				{
					continue;
				}
				++Matches;
				if (Items.Num() < Limit)
				{
					TSharedRef<FJsonObject> J = MakeShared<FJsonObject>();
					J->SetStringField(TEXT("class"), Cls);
					J->SetNumberField(TEXT("x"), Loc.X / 100.0);
					J->SetNumberField(TEXT("y"), Loc.Y / 100.0);
					J->SetNumberField(TEXT("z"), Loc.Z / 100.0);
					Items.Add(MakeShared<FJsonValueObject>(J));
				}
			}
			TSharedRef<FJsonObject> Root = MakeShared<FJsonObject>();
			Root->SetNumberField(TEXT("totalMatches"), Matches);
			Root->SetArrayField(TEXT("items"), Items);
			Result = FinishJson(Root);
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	FMcpToolResult ToolPlayerInventory()
	{
		UWorld* World = GetGameWorld();
		if (!World)
		{
			return {true, TEXT("{\"error\":\"no active game world\"}")};
		}
		FString Result;
		RunOnGameThread([&World, &Result]()
		{
			APlayerController* PC = World->GetFirstPlayerController();
			AFGCharacterPlayer* Char = PC ? Cast<AFGCharacterPlayer>(PC->GetPawn()) : nullptr;
			if (!Char || !Char->GetInventory())
			{
				Result = TEXT("{\"error\":\"no player inventory\"}");
				return;
			}
			TArray<FInventoryStack> Stacks;
			Char->GetInventory()->GetInventoryStacks(Stacks, false);
			TSharedRef<FJsonObject> Root = MakeShared<FJsonObject>();
			Root->SetNumberField(TEXT("usedSlots"), Stacks.Num());
			Root->SetArrayField(TEXT("items"), StacksToJson(Stacks));
			Result = FinishJson(Root);
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	FMcpToolResult ToolListStorages(const TSharedPtr<FJsonObject>& Args)
	{
		int32 Limit = 25;
		Args->TryGetNumberField(TEXT("limit"), Limit);
		Limit = FMath::Clamp(Limit, 1, 200);
		bool bIncludeEmpty = false;
		Args->TryGetBoolField(TEXT("include_empty"), bIncludeEmpty);
		double NX = 0, NY = 0, NZ = 0;
		const bool bNear = Args->TryGetNumberField(TEXT("near_x"), NX)
			&& Args->TryGetNumberField(TEXT("near_y"), NY)
			&& Args->TryGetNumberField(TEXT("near_z"), NZ);
		double Radius = 200.0;
		Args->TryGetNumberField(TEXT("radius_m"), Radius);

		UWorld* World = GetGameWorld();
		if (!World)
		{
			return {true, TEXT("{\"error\":\"no active game world\"}")};
		}
		FString Result;
		RunOnGameThread([&World, Limit, bIncludeEmpty, bNear, NX, NY, NZ, Radius, &Result]()
		{
			const FVector Center(NX * 100.0, NY * 100.0, NZ * 100.0);
			TArray<TSharedPtr<FJsonValue>> Items;
			int32 Total = 0;
			for (TActorIterator<AFGBuildableStorage> It(World); It; ++It)
			{
				if (!*It || !IsValid(*It) || (*It)->IsValidLowLevelFast(true) == false) continue;
				const FVector Loc = (*It)->GetActorLocation();
				if (bNear && FVector::Dist(Loc, Center) > Radius * 100.0)
				{
					continue;
				}
				++Total;
				if (Items.Num() >= Limit)
				{
					continue;
				}
				TArray<FInventoryStack> Stacks;
				// GetStorageInventory() AVs with drifted headers; enumerate components instead.
				TArray<UFGInventoryComponent*> Invs;
				(*It)->GetComponents<UFGInventoryComponent>(Invs);
				for (UFGInventoryComponent* Inv : Invs)
				{
					if (Inv) Inv->GetInventoryStacks(Stacks, false);
				}
				if (!bIncludeEmpty && Stacks.Num() == 0)
				{
					continue;
				}
				TSharedRef<FJsonObject> J = MakeShared<FJsonObject>();
				J->SetStringField(TEXT("class"), (*It)->GetClass()->GetName());
				J->SetNumberField(TEXT("x"), Loc.X / 100.0);
				J->SetNumberField(TEXT("y"), Loc.Y / 100.0);
				J->SetNumberField(TEXT("z"), Loc.Z / 100.0);
				J->SetArrayField(TEXT("items"), StacksToJson(Stacks));
				Items.Add(MakeShared<FJsonValueObject>(J));
			}
			TSharedRef<FJsonObject> Root = MakeShared<FJsonObject>();
			Root->SetNumberField(TEXT("totalStorages"), Total);
			Root->SetArrayField(TEXT("storages"), Items);
			Result = FinishJson(Root);
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	FMcpToolResult ToolSetRecipe(const TSharedPtr<FJsonObject>& Args)
	{
		double X = 0, Y = 0, Z = 0;
		if (!Args->TryGetNumberField(TEXT("x"), X) || !Args->TryGetNumberField(TEXT("y"), Y) || !Args->TryGetNumberField(TEXT("z"), Z))
		{
			return {true, TEXT("{\"error\":\"x,y,z (meters) required\"}")};
		}
		FString Product;
		FString Wanted;
		Args->TryGetStringField(TEXT("product"), Product);
		Args->TryGetStringField(TEXT("recipe"), Wanted);
		if (Product.IsEmpty() && Wanted.IsEmpty())
		{
			return {true, TEXT("{\"error\":\"product (localized substring) or recipe (exact name) required\"}")};
		}
		double Radius = 10.0;
		Args->TryGetNumberField(TEXT("radius_m"), Radius);

		UWorld* World = GetGameWorld();
		if (!World)
		{
			return {true, TEXT("{\"error\":\"no active game world\"}")};
		}
		FString Result;
		RunOnGameThread([&World, X, Y, Z, Radius, &Product, &Wanted, &Result]()
		{
			const FVector C(X * 100.0, Y * 100.0, Z * 100.0);
			AFGBuildableFactory* Mach = nullptr;
			float Best = 1e30f;
			for (TActorIterator<AFGBuildableFactory> It(World); It; ++It)
			{
				if (!*It || !IsValid(*It) || (*It)->IsValidLowLevelFast(true) == false) continue;
				const float D = FVector::Dist((*It)->GetActorLocation(), C);
				if (D < Best) { Best = D; Mach = *It; }
			}
			if (!Mach || Best > Radius * 100.0)
			{
				Result = FString::Printf(TEXT("{\"error\":\"no factory within %.0f m\"}"), Radius);
				return;
			}
			AFGBuildableManufacturer* Manu = Cast<AFGBuildableManufacturer>(Mach);
			if (!Manu)
			{
				Result = FString::Printf(TEXT("{\"error\":\"nearest is not a manufacturer\",\"class\":\"%s\"}"), *Mach->GetClass()->GetName());
				return;
			}
			TArray<TSubclassOf<UFGRecipe>> Available;
			Manu->GetAvailableRecipes(Available);
			const FString PF = LowerUnicode(Product);
			FString ChosenName, Candidates;
			TSubclassOf<UFGRecipe> Chosen = nullptr;
			for (TSubclassOf<UFGRecipe> RC : Available)
			{
				const UFGRecipe* RCD0 = RC ? RC.GetDefaultObject() : nullptr;
				if (!RCD0) continue;
				if (!Wanted.IsEmpty())
				{
					const FString RN = UFGRecipe::GetRecipeName(RC).ToString();
					if (LowerUnicode(RN) != LowerUnicode(Wanted) && RC->GetName() != Wanted) continue;
					Chosen = RC; ChosenName = RN; break;
				}
				for (const FItemAmount& P : RCD0->GetProducts())
				{
					const FString PN = ItemName(P.ItemClass);
					if (LowerUnicode(PN).Contains(PF))
					{
						Chosen = RC; ChosenName = PN; break;
					}
				}
				if (Chosen) break;
			}
			if (!Chosen)
			{
				for (TSubclassOf<UFGRecipe> RC : Available)
				{
					const UFGRecipe* RCD0 = RC ? RC.GetDefaultObject() : nullptr;
					if (!RCD0) continue;
					Candidates += UFGRecipe::GetRecipeName(RC).ToString() + TEXT("; ");
				}
				Result = FString::Printf(TEXT("{\"error\":\"product not in machine recipes\",\"available\":[\"%s\"]}"), *Candidates);
				return;
			}
			Manu->SetRecipe(Chosen);
			Result = FString::Printf(TEXT("{\"recipeSet\":true,\"machine\":\"%s\",\"product\":\"%s\"}"), *Mach->GetClass()->GetName(), *ChosenName);
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	// What a plant gives: leaves, wood, mycelia or petals. Nothing for rocks and other foliage.
	const UFGFoliageResourceUserData* PlantData(const UHierarchicalInstancedStaticMeshComponent* Plants)
	{
		UStaticMesh* Mesh = Plants ? Plants->GetStaticMesh().Get() : nullptr;
		const UFGFoliageResourceUserData* Data = Mesh ? Mesh->GetAssetUserData<UFGFoliageResourceUserData>() : nullptr;
		if (!Data) return nullptr;
		for (const FItemDropWithChance& Item : Data->GetPickupItems())
		{
			if (!Item.Drop.ItemClass) continue;
			const FString Name = Item.Drop.ItemClass->GetName();
			for (const TCHAR* Bio : {TEXT("Leaves"), TEXT("Wood"), TEXT("Mycelia"), TEXT("Petal")})
			{
				if (Name.Contains(Bio)) return Data;
			}
		}
		return nullptr;
	}

	FMcpToolResult ToolGroundZ(const TSharedPtr<FJsonObject>& Args)
	{
		double X = 0, Y = 0;
		if (!Args->TryGetNumberField(TEXT("x"), X) || !Args->TryGetNumberField(TEXT("y"), Y))
		{
			return {true, TEXT("{\"error\":\"x,y (meters) required\"}")};
		}
		UWorld* World = GetGameWorld();
		if (!World)
		{
			return {true, TEXT("{\"error\":\"no active game world\"}")};
		}
		FString Result;
		RunOnGameThread([&World, X, Y, &Result]()
		{
			FHitResult Hit;
			const FVector Start(X * 100.0, Y * 100.0, 50000.0);
			const FVector End(X * 100.0, Y * 100.0, -50000.0);
			FCollisionQueryParams Q(SCENE_QUERY_STAT(McpGroundZ), false);
			// Nor is the head of someone who stands or hovers there.
			for (FConstPlayerControllerIterator It = World->GetPlayerControllerIterator(); It; ++It)
			{
				const APlayerController* PC = It->Get();
				if (PC && PC->GetPawn()) Q.AddIgnoredActor(PC->GetPawn());
			}
			bool bHit = World->LineTraceSingleByChannel(Hit, Start, End, ECC_WorldStatic, Q);
			// The top of a tree is not the ground.
			for (int32 i = 0; i < 30 && bHit && PlantData(Cast<UHierarchicalInstancedStaticMeshComponent>(Hit.GetComponent())); ++i)
			{
				Q.AddIgnoredComponent(Hit.GetComponent());
				bHit = World->LineTraceSingleByChannel(Hit, Start, End, ECC_WorldStatic, Q);
			}
			if (bHit)
			{
				Result = FString::Printf(TEXT("{\"groundZ_m\":%.2f}"), Hit.ImpactPoint.Z / 100.0);
			}
			else
			{
				Result = TEXT("{\"groundZ_m\":null}");
			}
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	FMcpToolResult ToolResourceNodes(const TSharedPtr<FJsonObject>& Args)
	{
		int32 Limit = 60;
		Args->TryGetNumberField(TEXT("limit"), Limit);
		Limit = FMath::Clamp(Limit, 1, 2000);
		double NX = 0, NY = 0, Radius = 0.0;
		bool bNear = Args->TryGetNumberField(TEXT("near_x"), NX) && Args->TryGetNumberField(TEXT("near_y"), NY);
		Args->TryGetNumberField(TEXT("radius_m"), Radius);
		FString ResFilter;
		Args->TryGetStringField(TEXT("resource"), ResFilter);

		UWorld* World = GetGameWorld();
		if (!World)
		{
			return {true, TEXT("{\"error\":\"no active game world\"}")};
		}
		FString Result;
		RunOnGameThread([&World, Limit, bNear, NX, NY, Radius, &ResFilter, &Result]()
		{
			static const TCHAR* PurityNames[] = { TEXT("Impure"), TEXT("Normal"), TEXT("Pure") };
			TArray<TSharedPtr<FJsonValue>> Items;
			int32 Total = 0;
			const FString RF = LowerUnicode(ResFilter);
			for (TActorIterator<AFGResourceNode> It(World); It; ++It)
			{
				if (!*It || !IsValid(*It) || (*It)->IsValidLowLevelFast(true) == false) continue;
				const FVector LocPre = (*It)->GetActorLocation();
				if (bNear && Radius > 0.0) { const double ddx = LocPre.X / 100.0 - NX, ddy = LocPre.Y / 100.0 - NY; if (ddx*ddx + ddy*ddy > Radius*Radius) continue; }
				++Total;
				if (Items.Num() >= Limit)
				{
					continue;
				}
				const FString ResName = ItemName((*It)->GetResourceClass());
				if (!RF.IsEmpty() && !LowerUnicode(ResName).Contains(RF)) continue;
				const int32 Purity = (int32)(*It)->GetResourcePurity();
				TSharedRef<FJsonObject> J = MakeShared<FJsonObject>();
				J->SetStringField(TEXT("resource"), ItemName((*It)->GetResourceClass()));
				J->SetStringField(TEXT("purity"), Purity >= 0 && Purity < 3 ? PurityNames[Purity] : TEXT("Unknown"));
				const FVector Loc = (*It)->GetActorLocation();
				J->SetNumberField(TEXT("x"), Loc.X / 100.0);
				J->SetNumberField(TEXT("y"), Loc.Y / 100.0);
				J->SetNumberField(TEXT("z"), Loc.Z / 100.0);
				Items.Add(MakeShared<FJsonValueObject>(J));
			}
			TSharedRef<FJsonObject> Root = MakeShared<FJsonObject>();
			Root->SetNumberField(TEXT("totalNodes"), Total);
			Root->SetArrayField(TEXT("nodes"), Items);
			Result = FinishJson(Root);
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	FMcpToolResult ToolListRecipes(const TSharedPtr<FJsonObject>& Args)
	{
		FString Filter;
		Args->TryGetStringField(TEXT("item"), Filter);
		Filter = LowerUnicode(Filter);
		int32 Limit = 40;
		Args->TryGetNumberField(TEXT("limit"), Limit);
		Limit = FMath::Clamp(Limit, 1, 300);
		int32 Mode = 2; // 0=count only, 1=+product names, 2=full with ingredients
		Args->TryGetNumberField(TEXT("mode"), Mode);

		UWorld* World = GetGameWorld();
		if (!World)
		{
			return {true, TEXT("{\"error\":\"no active game world\"}")};
		}
		FString Result;
		RunOnGameThread([&World, &Filter, Limit, Mode, &Result]()
		{
			// NOTE: do NOT go through AFGGameState::GetRecipeManager() - its member layout
			// differs between our headers (CL491125) and the running game (CL513885).
			// Enumerate recipe classes directly instead (engine calls only, ABI-safe).
			auto AmountsToJson = [](const TArray<FItemAmount>& Amounts)
			{
				TArray<TSharedPtr<FJsonValue>> Arr;
				for (const FItemAmount& A : Amounts)
				{
					TSharedRef<FJsonObject> J = MakeShared<FJsonObject>();
					J->SetStringField(TEXT("item"), ItemName(A.ItemClass));
					J->SetNumberField(TEXT("count"), A.Amount);
					Arr.Add(MakeShared<FJsonValueObject>(J));
				}
				return Arr;
			};
			TArray<TSharedPtr<FJsonValue>> Items;
			int32 Matches = 0;
			UClass* RecipeBase = UFGRecipe::StaticClass();
			for (TObjectIterator<UClass> It; It; ++It)
			{
				UClass* RClass = *It;
				if (!RClass || !IsValid(RClass) || RClass->IsValidLowLevelFast(true) == false) continue;
				if (!RClass || RClass == RecipeBase || !RClass->IsChildOf(RecipeBase))
				{
					continue;
				}
				if (RClass->HasAnyClassFlags(EClassFlags::CLASS_Abstract | EClassFlags::CLASS_Deprecated))
				{
					continue;
				}
				const UFGRecipe* CDO = RClass->GetDefaultObject<UFGRecipe>();
				if (!CDO)
				{
					continue;
				}
				FString ProdNamesLower;
				const TArray<FItemAmount>* Products = nullptr;
				if (Mode >= 1)
				{
					Products = &CDO->GetProducts();
					for (const FItemAmount& P : *Products)
					{
						ProdNamesLower += LowerUnicode(ItemName(P.ItemClass)) + TEXT(";");
					}
					if (!Filter.IsEmpty() && !ProdNamesLower.Contains(Filter, ESearchCase::IgnoreCase))
					{
						continue;
					}
				}
				else
				{
					if (!Filter.IsEmpty())
					{
						continue; // filter requires names
					}
				}
				++Matches;
				if (Items.Num() >= Limit)
				{
					continue;
				}
				TSharedRef<FJsonObject> J = MakeShared<FJsonObject>();
				J->SetStringField(TEXT("recipe"), RClass ? RClass->GetName() : TEXT("?"));
				if (Mode >= 1 && Products)
				{
					J->SetArrayField(TEXT("products"), AmountsToJson(*Products));
					// Mark buildable recipes: product descriptor carries a hologram class,
					// so the build/build_belt tools can drive it through the game pipeline.
					for (const FItemAmount& P : *Products)
					{
						UClass* PCls = P.ItemClass;
						if (PCls && PCls->IsChildOf(UFGBuildDescriptor::StaticClass()))
						{
							UClass* HC = UFGBuildDescriptor::GetHologramClass(TSubclassOf<UFGBuildDescriptor>(PCls));
							if (HC)
							{
								J->SetBoolField(TEXT("buildable"), true);
								J->SetStringField(TEXT("hologram"), HC->GetName());
								break;
							}
						}
					}
				}
				if (Mode >= 2)
				{
					J->SetArrayField(TEXT("ingredients"), AmountsToJson(CDO->GetIngredients()));
				}
				Items.Add(MakeShared<FJsonValueObject>(J));
			}
			TSharedRef<FJsonObject> Root = MakeShared<FJsonObject>();
			Root->SetNumberField(TEXT("totalRecipes"), Matches);
			Root->SetArrayField(TEXT("items"), Items);
			Result = FinishJson(Root);
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	UClass* FindClassByPattern(UClass* Base, const FString& Pattern, TArray<FString>& OutNearMatches)
	{
		const FString P = LowerUnicode(Pattern);
		UClass* Best = nullptr;
		for (TObjectIterator<UClass> It; It; ++It)
		{
			UClass* C = *It;
			if (!C || !IsValid(C) || C->IsValidLowLevelFast(true) == false) continue;
			if (!C || C == Base || !C->IsChildOf(Base))
			{
				continue;
			}
			if (C->HasAnyClassFlags(EClassFlags::CLASS_Abstract | EClassFlags::CLASS_Deprecated))
			{
				continue;
			}
			const FString CName = LowerUnicode(C->GetName());
			if (CName == P)
			{
				return C; // exact class name wins immediately
			}
			if (CName.Contains(P))
			{
				if (!Best)
				{
					Best = C;
				}
				if (OutNearMatches.Num() < 8)
				{
					OutNearMatches.Add(C->GetName());
				}
			}
		}
		return Best;
	}

	TSubclassOf<UFGItemDescriptor> FindItemDescriptor(const FString& Query, TArray<FString>& OutNearMatches)
	{
		const FString Q = LowerUnicode(Query);
		UClass* Exact = nullptr;
		UClass* Partial = nullptr;
		for (TObjectIterator<UClass> It; It; ++It)
		{
			UClass* C = *It;
			if (!C || !IsValid(C) || C->IsValidLowLevelFast(true) == false) continue;
			if (!C || !C->IsChildOf(UFGItemDescriptor::StaticClass()))
			{
				continue;
			}
			if (C->HasAnyClassFlags(EClassFlags::CLASS_Abstract))
			{
				continue;
			}
			const FString Disp = LowerUnicode(UFGItemDescriptor::GetItemName(C).ToString());
			const FString CName = LowerUnicode(C->GetName());
			if (Disp == Q || CName == Q)
			{
				Exact = C;
				break;
			}
			if (!Partial && (Disp.Contains(Q) || CName.Contains(Q)))
			{
				Partial = C;
			}
			if ((Disp.Contains(Q) || CName.Contains(Q)) && OutNearMatches.Num() < 8)
			{
				OutNearMatches.Add(UFGItemDescriptor::GetItemName(C).ToString());
			}
		}
		return (Exact ? Exact : Partial);
	}

	FMcpToolResult ToolGiveItem(const TSharedPtr<FJsonObject>& Args)
	{
		FString ItemQuery;
		if (!Args->TryGetStringField(TEXT("item"), ItemQuery) || ItemQuery.IsEmpty())
		{
			return {true, TEXT("{\"error\":\"item (display name or class) required\"}")};
		}
		int32 Count = 1;
		Args->TryGetNumberField(TEXT("count"), Count);
		if (Count < 0) { Count = FMath::Clamp(Count, -10000, -1); }
		else { Count = FMath::Clamp(Count, 1, 10000); }
		double NX = 0, NY = 0, NZ = 0;
		const bool bStorage = Args->TryGetNumberField(TEXT("storage_x"), NX)
			&& Args->TryGetNumberField(TEXT("storage_y"), NY)
			&& Args->TryGetNumberField(TEXT("storage_z"), NZ);

		UWorld* World = GetGameWorld();
		if (!World)
		{
			return {true, TEXT("{\"error\":\"no active game world\"}")};
		}
		FString Result;
		RunOnGameThread([&World, &ItemQuery, Count, bStorage, NX, NY, NZ, &Result]()
		{
			TArray<FString> Near;
			TSubclassOf<UFGItemDescriptor> Desc = FindItemDescriptor(ItemQuery, Near);
			if (!Desc)
			{
				FString List;
				for (const FString& N : Near) { List += N + TEXT("; "); }
				Result = FString::Printf(TEXT("{\"error\":\"item not found\",\"nearMatches\":[\"%s\"]}"), *List);
				return;
			}
			UFGInventoryComponent* TargetInv = nullptr;
			auto PropInv=[&](AActor* A,const TCHAR* Name)->UFGInventoryComponent*
			{
				for (TFieldIterator<FObjectProperty> Pit(A->GetClass()); Pit; ++Pit)
				{
					if (FCString::Stricmp(*Pit->GetName(), Name) == 0)
					{
						UObject* V = Pit->GetObjectPropertyValue(A);
						return Cast<UFGInventoryComponent>(V);
					}
				}
				return nullptr;
			};
			if (bStorage)
			{
				const FVector Center(NX * 100.0, NY * 100.0, NZ * 100.0);
				// fuel generators within 15 m win over storages at any distance
				for (TActorIterator<AFGBuildableGeneratorFuel> It(World); It; ++It)
				{
					if (!*It || !IsValid(*It) || (*It)->IsValidLowLevelFast(true) == false) continue;
					const float D = FVector::Dist((*It)->GetActorLocation(), Center);
					if (D < 1500.f)
					{
						// NEVER call GetFuelInventory()/PropInv here: virtuals on generator
						// subclasses AV-crash with our older headers. Components are safe.
						TArray<UFGInventoryComponent*> Invs;
						(*It)->GetComponents<UFGInventoryComponent>(Invs);
						for (UFGInventoryComponent* I : Invs)
						{
							if (I) { TargetInv = I; break; }
						}
						if (TargetInv) break;
					}
				}
			}
			if (bStorage)
			{
				if (!TargetInv)
				{
					const FVector Center(NX * 100.0, NY * 100.0, NZ * 100.0);
					float BestDist = TNumericLimits<float>::Max();
					for (TActorIterator<AFGBuildableStorage> It(World); It; ++It)
					{
						if (!*It || !IsValid(*It) || (*It)->IsValidLowLevelFast(true) == false) continue;
						const float D = FVector::Dist((*It)->GetActorLocation(), Center);
						// GetStorageInventory()/PropInv AV with older headers: components only.
						UFGInventoryComponent* SI = nullptr;
						{
							TArray<UFGInventoryComponent*> Invs;
							(*It)->GetComponents<UFGInventoryComponent>(Invs);
							for (UFGInventoryComponent* I : Invs) { if (I) { SI = I; break; } }
						}
						if (D < BestDist && SI)
						{
							BestDist = D;
							TargetInv = SI;
						}
					}
					if (!TargetInv)
					{
						// generators: fill the fuel inventory when pointing at one
						for (TActorIterator<AFGBuildableGeneratorFuel> It(World); It; ++It)
						{
							if (!*It || !IsValid(*It) || (*It)->IsValidLowLevelFast(true) == false) continue;
							const float D = FVector::Dist((*It)->GetActorLocation(), Center);
								if (D < 3000.f)
								{
									TArray<UFGInventoryComponent*> Invs;
									(*It)->GetComponents<UFGInventoryComponent>(Invs);
									for (UFGInventoryComponent* I : Invs)
									{
										if (I) { TargetInv = I; break; }
									}
									if (TargetInv) break;
								}
						}
					}
					if (!TargetInv)
					{
						APlayerController* PC0 = World->GetFirstPlayerController();
						AFGCharacterPlayer* Ch0 = PC0 ? Cast<AFGCharacterPlayer>(PC0->GetPawn()) : nullptr;
						if (Ch0) TargetInv = Ch0->GetInventory(); // fell back to player inventory, caller can move it via UI/belt
					}
				}
			}
			else
			{
				APlayerController* PC = World->GetFirstPlayerController();
				AFGCharacterPlayer* Char = PC ? Cast<AFGCharacterPlayer>(PC->GetPawn()) : nullptr;
				TargetInv = Char ? Char->GetInventory() : nullptr;
			}
			if (!TargetInv)
			{
				Result = TEXT("{\"error\":\"no target inventory\"}");
				return;
			}
			const FInventoryItem Item(Desc);
			if (Count < 0)
			{
				const int32 Want = -Count;
				const int32 Have = TargetInv->GetNumItems(Desc);
				const int32 Rem = FMath::Min(Want, Have);
				if (Rem > 0) { TargetInv->Remove(Desc, Rem); }
				Result = FString::Printf(TEXT("{\"item\":\"%s\",\"removed\":%d,\"requested\":%d}"), *UFGItemDescriptor::GetItemName(Desc).ToString(), Rem, Want);
			}
			else
			{
				int32 Added = 0;
				for (int32 i = 0; i < Count; ++i)
				{
					if (!TargetInv->AddItem(Item))
					{
						break;
					}
					++Added;
				}
				const AActor* Tgt = TargetInv->GetOwner();
				const FString TgtCls = Tgt ? Tgt->GetClass()->GetName() : TEXT("?");
				const FString DbgInv = FString::Printf(TEXT("size=%d,begun=%d,reg=%d,items=%d"),
					TargetInv->GetSizeLinear(),
					Tgt && Tgt->HasActorBegunPlay() ? 1 : 0,
					TargetInv->IsRegistered() ? 1 : 0,
					TargetInv->GetNumItems(Desc));
				Result = FString::Printf(TEXT("{\"item\":\"%s\",\"added\":%d,\"requested\":%d,\"target\":\"%s\",\"bStorage\":%s,\"dbg\":\"%s\"}"), *UFGItemDescriptor::GetItemName(Desc).ToString(), Added, Count, *TgtCls, bStorage ? TEXT("true") : TEXT("false"), *DbgInv);
			}
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	// =====================================================================
	// Hologram build pipeline - everything is built exactly like the player
	// does it with the build gun: spawn hologram from recipe, feed it hit
	// results (placement/snap/ground logic runs inside game code), step
	// multi-step placement ("clicks"), validate through the game's own
	// rules and finally Construct() - which spawns the real buildable(s)
	// with proper spline geometry, connector snapping, power linking and
	// child support poles.
	// =====================================================================

	FHitResult MakePointHit(const FVector& Pos, AActor* TargetActor, const FVector& Normal)
	{
		// This engine build's FHitResult identifies the hit actor via HitObjectHandle
		// (FActorInstanceHandle); there is no Actor/bStartInside/TraceTag member.
		FHitResult Hit;
		Hit.Init(Pos, Pos);
		Hit.bBlockingHit = true;
		Hit.Time = 0.f;
		Hit.Distance = 0.f;
		Hit.Location = Pos;
		Hit.ImpactPoint = Pos;
		Hit.Normal = Normal.GetSafeNormal();
		Hit.ImpactNormal = Hit.Normal;
		if (TargetActor)
		{
			Hit.HitObjectHandle = FActorInstanceHandle(TargetActor);
		}
		return Hit;
	}

	// Resolve a user query ("smelter", "Conveyor Belt Mk1", "Build_SmelterMk1"...) to a
	// recipe whose product is a build descriptor with a hologram class.
	bool ResolveBuildRecipe(const FString& Query, TSubclassOf<UFGRecipe>& OutRecipe, FString& OutProduct, TArray<FString>& Near)
	{
		const FString Q = LowerUnicode(Query);
		UClass* RecipeBase = UFGRecipe::StaticClass();
		TSubclassOf<UFGRecipe> Partial = nullptr;
		for (TObjectIterator<UClass> It; It; ++It)
		{
			UClass* RClass = *It;
			if (!RClass || !IsValid(RClass) || RClass->IsValidLowLevelFast(true) == false) continue;
			if (!RClass || RClass == RecipeBase || !RClass->IsChildOf(RecipeBase)) continue;
			if (RClass->HasAnyClassFlags(EClassFlags::CLASS_Abstract | EClassFlags::CLASS_Deprecated)) continue;
			const UFGRecipe* CDO = RClass->GetDefaultObject<UFGRecipe>();
			if (!CDO) continue;
			for (const FItemAmount& P : CDO->GetProducts())
			{
				UClass* PCls = P.ItemClass;
				if (!PCls || !PCls->IsChildOf(UFGBuildDescriptor::StaticClass())) continue;
				if (!UFGBuildDescriptor::GetHologramClass(TSubclassOf<UFGBuildDescriptor>(PCls))) continue;
				const FString Disp = LowerUnicode(UFGItemDescriptor::GetItemName(PCls).ToString());
				const FString CName = LowerUnicode(PCls->GetName());
				if (Disp == Q || CName == Q)
				{
					OutRecipe = RClass;
					OutProduct = UFGItemDescriptor::GetItemName(PCls).ToString();
					return true;
				}
				if (Disp.Contains(Q) || CName.Contains(Q))
				{
					if (!Partial) Partial = RClass;
					if (Near.Num() < 8) Near.Add(UFGItemDescriptor::GetItemName(PCls).ToString());
				}
			}
		}
		if (Partial)
		{
			OutRecipe = Partial;
			const UFGRecipe* CDO = Partial->GetDefaultObject<UFGRecipe>();
			OutProduct = (CDO && !CDO->GetProducts().IsEmpty()) ? ItemName(CDO->GetProducts()[0].ItemClass) : FString();
			return true;
		}
		return false;
	}

	FString HoloDisqualifierText(AFGHologram* H)
	{
		TArray<TSubclassOf<UFGConstructDisqualifier>> Disqs;
		H->GetConstructDisqualifiers(Disqs);
		FString Out;
		for (TSubclassOf<UFGConstructDisqualifier> D : Disqs)
		{
			if (!D) continue;
			const FString Name = D->GetName();
			const FString Text = UFGConstructDisqualifier::GetDisqualifyingText(D).ToString();
			if (!Out.IsEmpty()) Out += TEXT("; ");
			Out += Name + (Text.IsEmpty() ? FString() : FString::Printf(TEXT(" (%s)"), *Text));
		}
		return Out;
	}

	// ---- Beltline: paying and refunding like the build gun ----

	UFGInventoryComponent* PlayerInventory(UWorld* World)
	{
		APlayerController* PC = World->GetFirstPlayerController();
		AFGCharacterPlayer* Char = PC ? Cast<AFGCharacterPlayer>(PC->GetPawn()) : nullptr;
		return Char ? Char->GetInventory() : nullptr;
	}

	// What the player owns: carried, plus the Dimensional Depot.
	int32 Owned(UWorld* World, UFGInventoryComponent* Inv, TSubclassOf<UFGItemDescriptor> Item)
	{
		AFGCentralStorageSubsystem* Depot = AFGCentralStorageSubsystem::Get(World);
		return (Inv ? Inv->GetNumItems(Item) : 0) + (Depot ? Depot->GetNumItemsFromCentralStorage(Item) : 0);
	}

	void Pay(UWorld* World, UFGInventoryComponent* Inv, TSubclassOf<UFGItemDescriptor> Item, int32 Amount)
	{
		const AFGPlayerState* State = Inv->GetOwningPlayerState();
		const bool bCarriedFirst = !State || State->GetTakeFromInventoryBeforeCentralStorage();
		UFGInventoryLibrary::GrabItemsFromInventoryAndCentralStorage(
			Inv, AFGCentralStorageSubsystem::Get(World), bCarriedFirst, Item, Amount);
	}

	// Validate + construct + reconcile build cost against what the player owns.
	// Destroys the hologram on every path. Returns a JSON result string.
	FString FinishHoloBuild(AFGHologram* H, UWorld* World, const FString& Label, bool bDryRun = false)
	{
		if (!H) return FString::Printf(TEXT("{\"error\":\"%s: hologram spawn failed\"}"), *Label);

		UFGInventoryComponent* Inv = PlayerInventory(World);
		const AFGRecipeManager* Unlocked = AFGRecipeManager::Get(World);
		if (Unlocked && H->GetRecipe() && !Unlocked->IsRecipeAvailable(H->GetRecipe()))
		{
			H->Destroy();
			return FString::Printf(TEXT("{\"error\":\"%s: not unlocked yet\"}"), *Label);
		}

		// The game keeps FGCDInitializing on the disqualifier list until the hologram
		// has ticked a few times after spawn. We run synchronously on the game thread,
		// so pump the hologram's own Tick() (public virtual, exported) to fast-forward
		// that initialization instead of waiting for real frames.
		for (int32 t = 0; t < 60; ++t)
		{
			H->ValidatePlacementAndCost(Inv);
			if (H->CanConstruct()) break;
			TArray<TSubclassOf<UFGConstructDisqualifier>> DqNow;
			H->GetConstructDisqualifiers(DqNow);
			bool bInitializing = false;
			for (TSubclassOf<UFGConstructDisqualifier> D : DqNow)
			{
				if (D && (LowerUnicode(D->GetName()).Contains(TEXT("initializing")) || UFGConstructDisqualifier::GetIsSoftDisqualifier(D)))
				{
					bInitializing = true;
					break;
				}
			}
			if (!bInitializing) break;
			if (!H->HasActorBegunPlay())
			{
				H->DispatchBeginPlay();
			}
			H->Tick(0.05f);
		}

		H->ValidatePlacementAndCost(Inv);
		if (bDryRun)
		{
			const FString Dq = HoloDisqualifierText(H);
			// Mirror the real path: init/soft disqualifiers do not block construction.
			bool bValid = H->CanConstruct();
			if (!bValid)
			{
				TArray<TSubclassOf<UFGConstructDisqualifier>> DqDry;
				H->GetConstructDisqualifiers(DqDry);
				bValid = DqDry.Num() > 0;
				for (TSubclassOf<UFGConstructDisqualifier> D : DqDry)
				{
					if (!D || !(LowerUnicode(D->GetName()).Contains(TEXT("initializing")) || UFGConstructDisqualifier::GetIsSoftDisqualifier(D)))
					{
						bValid = false;
						break;
					}
				}
			}
			const FVector HL = H->GetActorLocation();
			H->Destroy();
			return FString::Printf(TEXT("{\"dryRun\":true,\"valid\":%s,\"reasons\":\"%s\",\"at\":{\"x\":%.2f,\"y\":%.2f,\"z\":%.2f}}"),
				bValid ? TEXT("true") : TEXT("false"), *Dq, HL.X / 100.0, HL.Y / 100.0, HL.Z / 100.0);
		}
		if (!H->CanConstruct())
		{
			// FGCDInitializing is UI noise: Construct() succeeds without it cleared
			// (verified live). Soft disqualifiers (yellow clearance warnings) are
			// buildable in vanilla too. Only when EVERY remaining reason is init/soft
			// do we reset the list and construct; genuine hard rejections still fail.
			TArray<TSubclassOf<UFGConstructDisqualifier>> DqSoft;
			H->GetConstructDisqualifiers(DqSoft);
			bool bOnlyInit = DqSoft.Num() > 0;
			for (TSubclassOf<UFGConstructDisqualifier> D : DqSoft)
			{
				if (!D || !(LowerUnicode(D->GetName()).Contains(TEXT("initializing")) || UFGConstructDisqualifier::GetIsSoftDisqualifier(D)))
				{
					bOnlyInit = false;
					break;
				}
			}
			if (bOnlyInit)
			{
				H->ResetConstructDisqualifiers();
				H->SetPlacementMaterialState(EHologramMaterialState::HMS_OK);
			}
			else
			{
				const FString Dq = HoloDisqualifierText(H);
				H->Destroy();
				return FString::Printf(TEXT("{\"error\":\"placement rejected by game rules\",\"holoClass\":\"%s\",\"reasons\":\"%s\"}"),
					*H->GetClass()->GetName(), *Dq);
			}
		}

		// Snapshot cost items before Construct so we can tell whether the game
		// itself deducted them; deduct only any shortfall ourselves afterwards.
		const TArray<FItemAmount> Cost = H->GetCost(true);
		TMap<UClass*, int32> BeforeByClass;
		if (Inv)
		{
			for (const FItemAmount& C : Cost)
			{
				UClass* IC = C.ItemClass;
				if (IC && !BeforeByClass.Contains(IC)) BeforeByClass.Add(IC, Owned(World, Inv, C.ItemClass));
			}
		}

		TArray<AActor*> Children;
		AActor* Built = nullptr;
		UWorld* BuildWorld = H->GetWorld();
		const FVector HoloPos = H->GetActorLocation();
		auto DoConstructOnce = [&](void) -> AActor*
		{
			// A default FNetConstructionID{-1,0,0} never gets its construction ACK,
			// which can leave spawned buildables in limbo (ghost builds: Construct
			// returns an actor that vanishes right after). Mint a real id like the
			// game's build gun does.
			FNetConstructionID NetID;
			if (AFGBuildableSubsystem* Sub = AFGBuildableSubsystem::Get(H))
				NetID = Sub->GetNewNetConstructionID();
			TArray<AActor*> Kids;
			AActor* B = nullptr;
			if (AFGBuildableHologram* BH = Cast<AFGBuildableHologram>(H))
				B = BH->Construct(Kids, NetID);
			else
				B = H->Construct(Kids, NetID);
			Children.Append(Kids);
			return B;
		};
		auto SeenInWorld = [&](void) -> bool
		{
			for (TActorIterator<AFGBuildable> It(BuildWorld); It; ++It)
			{
				if (!*It || !IsValid(*It) || (*It)->IsValidLowLevelFast(true) == false) continue;
				const AFGBuildable* B = *It;
 if (!B || !IsValid(B) || B->IsValidLowLevelFast(true) == false) continue;
				if (IsValid(B) && FVector::DistSquared2D(B->GetActorLocation(), HoloPos) < 900.f)
					return true;
			}
			// Lightweight classes (foundations, walls...) are stored as instances
			// in the subsystem - no actor is left behind on purpose. Check there too.
			if (AFGLightweightBuildableSubsystem* LW = AFGLightweightBuildableSubsystem::Get(BuildWorld))
			{
				for (const auto& Kv : LW->GetAllLightweightBuildableInstances())
				{
					for (const FRuntimeBuildableInstanceData& D : Kv.Value)
					{
						if (!D.BuiltWithRecipe) continue;
						if (FVector::DistSquared2D(D.Transform.GetTranslation(), HoloPos) < 900.f)
							return true;
					}
				}
			}
			return false;
		};
		Built = DoConstructOnce();
		bool bSeen = SeenInWorld();
		if (!bSeen)
		{
			// ghost retry: construct once more with a fresh net id
			Built = DoConstructOnce();
			bSeen = SeenInWorld();
		}
		const bool bVerified = bSeen || (Built && IsValid(Built));
		H->Destroy();

		if (!bVerified)
		{
			FString Dbg = TEXT("null");
			int32 TotalBuildables = 0;
			for (TActorIterator<AFGBuildable> It(BuildWorld); It; ++It)
			{
				if (!*It || !IsValid(*It) || (*It)->IsValidLowLevelFast(true) == false) continue;
				++TotalBuildables;
			}
			if (Built && IsValid(Built))
			{
				const FVector BL = Built->GetActorLocation();
				Dbg = FString::Printf(TEXT("loc=%.1f,%.1f,%.1f root=%d begun=%d"),
					BL.X / 100.0, BL.Y / 100.0, BL.Z / 100.0,
					Built->GetRootComponent() ? 1 : 0, Built->HasActorBegunPlay() ? 1 : 0);
			}
			return FString::Printf(TEXT("{\"error\":\"%s: construct produced no registered actor (ghost)\",\"gotClass\":\"%s\",\"builtInfo\":\"%s\",\"worldBuildables\":%d}"),
				*Label, Built ? *Built->GetClass()->GetName() : TEXT("null"), *Dbg, TotalBuildables);
		}

		int32 Deducted = 0;
		if (Inv && !Inv->GetNoBuildCost())
		{
			for (const FItemAmount& C : Cost)
			{
				UClass* IC = C.ItemClass;
				if (!IC) continue;
				// An item can appear more than once in the cost, so settle the total once.
				int32* Before = BeforeByClass.Find(IC);
				if (!Before) continue;
				int32 Due = 0;
				for (const FItemAmount& Same : Cost) if (Same.ItemClass == C.ItemClass) Due += Same.Amount;
				const int32 Missing = Due - (*Before - Owned(World, Inv, C.ItemClass));
				BeforeByClass.Remove(IC);
				if (Missing > 0)
				{
					Pay(World, Inv, C.ItemClass, Missing);
					Deducted += Missing;
				}
			}
		}

		const bool bHasBuilt = Built && IsValid(Built);
		const FVector Loc = bHasBuilt ? Built->GetActorLocation() : HoloPos;
		const FString Cls = bHasBuilt ? Built->GetClass()->GetName() : TEXT("lightweight-instance");
		return FString::Printf(TEXT("{\"built\":\"%s\",\"at\":{\"x\":%.1f,\"y\":%.1f,\"z\":%.1f},\"yaw\":%.0f,\"children\":%d,\"extraCostDeducted\":%d}"),
			*Cls, Loc.X / 100.0, Loc.Y / 100.0, Loc.Z / 100.0,
			bHasBuilt ? Built->GetActorRotation().Yaw : 0.f, Children.Num(), Deducted);
	}

	FMcpToolResult ToolResourceNode(const TSharedPtr<FJsonObject>& Args)
	{
		double X = 0, Y = 0, R = 40;
		if (!Args->TryGetNumberField(TEXT("x"), X) || !Args->TryGetNumberField(TEXT("y"), Y))
		{
			return {true, TEXT("{\"error\":\"x,y required\"}")};
		}
		Args->TryGetNumberField(TEXT("radius_m"), R);
		bool bClear = false, bProbe = false, bFix = false;
		int32 FixStep = 4;
		Args->TryGetBoolField(TEXT("clear_occupied"), bClear);
		// probe_miner removed for release: the hologram probe loop AV-crashes the game.
		Args->TryGetBoolField(TEXT("fix_miner"), bFix);
		Args->TryGetNumberField(TEXT("step"), FixStep);

		UWorld* World = GetGameWorld();
		if (!World)
		{
			return {true, TEXT("{\"error\":\"no active game world\"}")};
		}
		FString Result;
		RunOnGameThread([&World, X, Y, R, bClear, bProbe, bFix, FixStep, &Result]()
		{
			const FVector Center(X * 100.0, Y * 100.0, -4500.0);
			AFGResourceNodeBase* N = nullptr;
			double BestD = 1e9;
			for (TActorIterator<AFGResourceNodeBase> It(World); It; ++It)
			{
				AFGResourceNodeBase* C = *It;
				if (!C || !IsValid(C)) continue;
				const double D = FVector::DistSquared(C->GetActorLocation(), Center);
				if (D < BestD) { BestD = D; N = C; }
			}
			if (!N || BestD > (R * 100.0) * (R * 100.0))
			{
				Result = FString::Printf(TEXT("{\"error\":\"no resource node within %.0f m\"}"), R);
				return;
			}
			bool bOcc = false;
			UE_LOG(LogTemp, Warning, TEXT("MCPFIX p1 node=%s"), *GetNameSafe(N));
			for (TFieldIterator<FBoolProperty> Bit(N->GetClass()); Bit; ++Bit)
			{
				if (FCString::Stricmp(*Bit->GetName(), TEXT("mIsOccupied")) == 0)
				{
					bOcc = Bit->GetPropertyValue_InContainer(N);
					if (bClear && bOcc)
					{
						const bool bFalse = false;
						Bit->SetPropertyValue_InContainer(N, bFalse);
						bOcc = false;
					}
					break;
				}
			}
			FString FixInfo = TEXT("null");
			if (bFix)
			{
				AFGBuildableResourceExtractorBase* Miner = nullptr;
				double MD = 1e9;
				for (TActorIterator<AFGBuildableResourceExtractorBase> It(World); It; ++It)
				{
					AFGBuildableResourceExtractorBase* M = *It;
					if (!M || !IsValid(M)) continue;
					const double D = FVector::DistSquared(M->GetActorLocation(), N->GetActorLocation());
					if (D < MD) { MD = D; Miner = M; }
				}
				UE_LOG(LogTemp, Warning, TEXT("MCPFIX p2 miner=%s md=%.0f"), *GetNameSafe(Miner), MD);
				if (!Miner || MD > 2500.0 * 2500.0)
				{
					FixInfo = TEXT("{\"error\":\"no extractor within 25 m\"}");
				}
				else
				{
					// Property-offset experiments failed (FindFProperty reads vtable-region garbage
					// on this runtime build; writing through it would corrupt memory). Use the
					// vanilla claim path only: SetResourceNode takes a plain AFGResourceNode*
					// (no interface types anywhere) and does assign + claim + OnExtractableResourceSet.
					AFGResourceNode* RN = Cast<AFGResourceNode>(N);
					if (!RN)
					{
						FixInfo = FString::Printf(TEXT("{\"error\":\"node %s is not AFGResourceNode\"}"), *GetNameSafe(N->GetClass()));
					}
					else
					{
						// step 5 = read-only diagnostic: dump every object property whose name
						// mentions Extract/Resource with owner class, offset and raw pointer.
						// No dereference anywhere (garbage pointers must never be touched).
						if (FixStep == 5)
						{
							FString Dump = TEXT("[");
							bool bFirst = true;
							for (TFieldIterator<FProperty> P(Miner->GetClass(), EFieldIteratorFlags::IncludeSuper); P; ++P)
							{
								FProperty* Prop = *P;
								FObjectProperty* OP2 = CastField<FObjectProperty>(Prop);
								if (!OP2) continue;
								FString PN = Prop->GetName();
								if (!PN.Contains(TEXT("Extract")) && !PN.Contains(TEXT("Resource"))) continue;
								UObject* Raw = OP2->GetObjectPropertyValue(Miner);
								if (!bFirst) Dump += TEXT(",");
								bFirst = false;
								Dump += FString::Printf(TEXT("{\"name\":\"%s\",\"owner\":\"%s\",\"off\":%u,\"raw\":\"%p\"}"),
									*PN, *GetNameSafe(Prop->GetOwnerClass()), Prop->GetOffset_ForInternal(), Raw);
							}
							Dump += TEXT("]");
							UE_LOG(LogTemp, Warning, TEXT("MCPFIX step5 dump: %s"), *Dump);
							FixInfo = Dump;
						}
						else
						{
							// NEVER call N->SetIsOccupied() on BP_ResourceDeposit_C: it AV-crashes
							// the game (verified twice). SetResourceNode claims the node internally.
							Miner->SetResourceNode(RN);
							UE_LOG(LogTemp, Warning, TEXT("MCPFIX p6 SetResourceNode done"));
						FixInfo = FString::Printf(TEXT("{\"miner\":\"%s\",\"step\":%d,\"at\":{\"x\":%.1f,\"y\":%.1f},\"claimed\":true}"),
							*GetNameSafe(Miner->GetClass()), FixStep,
							Miner->GetActorLocation().X / 100.0, Miner->GetActorLocation().Y / 100.0);
						}
					}
				}
			}
			FString SnapInfo = TEXT("null");
			FString Dqs = TEXT("\"\"");
			FString HoloAt = TEXT("{}");
			if (bProbe)
			{
				TSubclassOf<UFGRecipe> Recipe = nullptr;
				FString ProductName;
				TArray<FString> Near;
				if (!ResolveBuildRecipe(TEXT("Miner"), Recipe, ProductName, Near))
				{
					Result = FString::Printf(TEXT("{\"error\":\"miner recipe not found\",\"occupied\":%s}"), bOcc ? TEXT("true") : TEXT("false"));
					return;
				}
				APlayerController* PC = World->GetFirstPlayerController();
				AFGCharacterPlayer* Char = PC ? Cast<AFGCharacterPlayer>(PC->GetPawn()) : nullptr;
				AFGHologram* H = AFGHologram::SpawnHologramFromRecipe(Recipe, Char ? (AActor*)Char : (AActor*)World->GetWorldSettings(), N->GetActorLocation(), Char);
				if (H)
				{
					FVector NodeLoc = N->GetActorLocation();
					FHitResult NodeHit;
					bool bReal = false;
					const FVector NUp = NodeLoc + FVector(0, 0, 2000.0);
					const FVector NDn = NodeLoc - FVector(0, 0, 3000.0);
					FCollisionQueryParams NP(FName(TEXT("McpNodeTrace2")));
					for (ECollisionChannel Ch : { ECC_Visibility, ECC_WorldStatic, ECC_GameTraceChannel1 })
					{
						if (World->LineTraceSingleByChannel(NodeHit, NUp, NDn, Ch, NP) && NodeHit.GetActor() == N)
						{
							bReal = true;
							break;
						}
					}
					if (!bReal)
					{
						NodeLoc.Z += 150.0;
						NodeHit = MakePointHit(NodeLoc, N, FVector::UpVector);
						TArray<UActorComponent*> Comps;
						N->GetComponents(Comps);
						for (UActorComponent* C : Comps)
						{
							if (UPrimitiveComponent* P = Cast<UPrimitiveComponent>(C)) { NodeHit.Component = P; break; }
						}
					}
					H->PreHologramPlacement(NodeHit, false);
					const bool bSnap = H->TrySnapToActor(NodeHit);
					H->SetHologramLocationAndRotation(NodeHit);
					H->UpdateHologramPlacement(NodeHit);
					H->UpdateHologramPlacement(NodeHit);
					if (!H->HasActorBegunPlay()) { H->DispatchBeginPlay(); }
					APlayerController* PC2 = World->GetFirstPlayerController();
					AFGCharacterPlayer* Char2 = PC2 ? Cast<AFGCharacterPlayer>(PC2->GetPawn()) : nullptr;
					UFGInventoryComponent* Inv2 = Char2 ? Char2->GetInventory() : nullptr;
					for (int32 t = 0; t < 30; ++t) { H->Tick(0.05f); }
					H->ValidatePlacementAndCost(Inv2);
					UObject* SnapObj = nullptr;
					for (TFieldIterator<FInterfaceProperty> Iit(H->GetClass()); Iit; ++Iit)
					{
						if (FCString::Stricmp(*Iit->GetName(), TEXT("mSnappedExtractableResource")) == 0)
						{
							const FScriptInterface* SI = Iit->GetPropertyValuePtr(H);
							if (SI) { SnapObj = SI->GetObject(); }
							break;
						}
					}
					const FVector HL = H->GetActorLocation();
					SnapInfo = FString::Printf(TEXT("{\"snapRet\":%s,\"realHit\":%s,\"obj\":\"%s\"}"),
						bSnap ? TEXT("true") : TEXT("false"), bReal ? TEXT("true") : TEXT("false"),
						SnapObj ? *SnapObj->GetClass()->GetName() : TEXT("NULL"));
					Dqs = FString(TEXT("\"")) + HoloDisqualifierText(H) + FString(TEXT("\""));
					HoloAt = FString::Printf(TEXT("{\"x\":%.1f,\"y\":%.1f,\"z\":%.1f}"), HL.X / 100.0, HL.Y / 100.0, HL.Z / 100.0);
					H->Destroy();
				}
				else
				{
					SnapInfo = TEXT("{\"error\":\"hologram spawn failed\"}");
				}
			}
			const FVector NL = N->GetActorLocation();
			Result = FString::Printf(TEXT("{\"node\":\"%s\",\"at\":{\"x\":%.1f,\"y\":%.1f,\"z\":%.1f},\"occupied\":%s,\"fix\":%s,\"snapped\":%s,\"disqualifiers\":%s,\"holoAt\":%s}"),
				*GetNameSafe(N->GetClass()), NL.X / 100.0, NL.Y / 100.0, NL.Z / 100.0,
				bOcc ? TEXT("true") : TEXT("false"), *FixInfo, *SnapInfo, *Dqs, *HoloAt);
		});
		return {false, Result};
	}

	FMcpToolResult ToolBuild(const TSharedPtr<FJsonObject>& Args)
	{
		FString Query;
		if (!Args->TryGetStringField(TEXT("query"), Query) || Query.IsEmpty())
		{
			return {true, TEXT("{\"error\":\"query (product display name or class, e.g. 'Smelter' / 'Foundation') required\"}")};
		}
		double X = 0, Y = 0, Z = 0, Yaw = 0;
		if (!Args->TryGetNumberField(TEXT("x"), X) || !Args->TryGetNumberField(TEXT("y"), Y) || !Args->TryGetNumberField(TEXT("z"), Z))
		{
			return {true, TEXT("{\"error\":\"arguments x,y,z (meters) required\"}")};
		}
		Args->TryGetNumberField(TEXT("yaw"), Yaw);
		double FlatZ = 0;
		const bool bFlat = Args->TryGetNumberField(TEXT("flat_z"), FlatZ);
		bool DryRun = false;
		const bool bDry = Args->TryGetBoolField(TEXT("dry_run"), DryRun) && DryRun;
		// grid: snap x,y to world-grid cell centers (cell size g, centers at k*g + g/2,
		// which is exactly how the game's 8m foundation grid sits around world origin).
		double Grid = 0;
		Args->TryGetNumberField(TEXT("grid"), Grid);
		if (Grid > 0.0)
		{
			const double G = Grid * 100.0;
			X = (FMath::FloorToDouble(X * 100.0 / G) * G + G * 0.5) / 100.0;
			Y = (FMath::FloorToDouble(Y * 100.0 / G) * G + G * 0.5) / 100.0;
		}

		UWorld* World = GetGameWorld();
		if (!World)
		{
			return {true, TEXT("{\"error\":\"no active game world\"}")};
		}
		FString Result;
		RunOnGameThread([&World, &Query, X, Y, Z, Yaw, bFlat, FlatZ, bDry, DryRun, &Result]()
		{
			TSubclassOf<UFGRecipe> Recipe = nullptr;
			FString ProductName;
			TArray<FString> Near;
			if (!ResolveBuildRecipe(Query, Recipe, ProductName, Near))
			{
				FString List;
				for (const FString& N : Near) { List += N + TEXT("; "); }
				Result = FString::Printf(TEXT("{\"error\":\"no buildable recipe matched\",\"nearMatches\":[\"%s\"]}"), *List);
				return;
			}

			APlayerController* PC = World->GetFirstPlayerController();
			AFGCharacterPlayer* Char = PC ? Cast<AFGCharacterPlayer>(PC->GetPawn()) : nullptr;
			const FVector Target(X * 100.0, Y * 100.0, Z * 100.0);

			AFGHologram* H = AFGHologram::SpawnHologramFromRecipe(Recipe, Char ? (AActor*)Char : (AActor*)World->GetWorldSettings(), Target, Char);
			if (!H)
			{
				Result = FString::Printf(TEXT("{\"error\":\"recipe %s has no hologram or spawn failed\"}"), *Recipe->GetName());
				return;
			}

			// Extractor holograms must snap onto a real resource-node actor: the vanilla
			// build gun hits the node's collider; a plain ground trace fails NeedsResourceNode.
			if (H->IsA(AFGResourceExtractorHologram::StaticClass()))
			{
				AFGResourceNodeBase* BestNode = nullptr;
				double BestD = 1e9;
				for (TObjectIterator<AFGResourceNodeBase> It; It; ++It)
				{
					AFGResourceNodeBase* N = *It;
					if (!N || !IsValid(N) || N->IsValidLowLevelFast(true) == false) continue;
					if (!N || !IsValid(N)) continue;
					const double D = FVector::DistSquared(N->GetActorLocation(), Target);
					if (D < BestD) { BestD = D; BestNode = N; }
				}
				if (BestNode && BestD < 12000.0 * 12000.0) // within 120 m
				{
					FVector NodeLoc = BestNode->GetActorLocation();
					FHitResult NodeHit;
					bool bRealNodeHit = false;
					// Real trace onto the deposit mesh (like the player's aim ray).
					const FVector NUp = NodeLoc + FVector(0, 0, 2000.0);
					const FVector NDn = NodeLoc - FVector(0, 0, 3000.0);
					FCollisionQueryParams NP(FName(TEXT("McpNodeTrace")));
					for (ECollisionChannel Ch : { ECC_Visibility, ECC_WorldStatic, ECC_GameTraceChannel1 })
					{
						if (World->LineTraceSingleByChannel(NodeHit, NUp, NDn, Ch, NP) && NodeHit.GetActor() == BestNode)
						{
							bRealNodeHit = true;
							break;
						}
					}
					if (!bRealNodeHit)
					{
						NodeLoc.Z += 150.0;
						NodeHit = MakePointHit(NodeLoc, BestNode, FVector::UpVector);
						TArray<UActorComponent*> Comps;
						BestNode->GetComponents(Comps);
						for (UActorComponent* C : Comps)
						{
							if (UPrimitiveComponent* P = Cast<UPrimitiveComponent>(C)) { NodeHit.Component = P; break; }
						}
					}
					H->SetScrollRotateValue(FMath::RoundToInt32(Yaw));
					H->PreHologramPlacement(NodeHit, false);
					const bool bSnap = H->TrySnapToActor(NodeHit);
					H->SetHologramLocationAndRotation(NodeHit);
					H->UpdateHologramPlacement(NodeHit);
					H->UpdateHologramPlacement(NodeHit);
					const FVector HL = H->GetActorLocation();
					Result = FinishHoloBuild(H, World, TEXT("build"), bDry);
					if (Result.StartsWith(TEXT("{\"built\"")))
					{
						Result = Result.Left(Result.Len() - 1) + FString::Printf(TEXT(",\"product\":\"%s\",\"nodeSnap\":true}"), *ProductName);
					}
					else if (Result.StartsWith(TEXT("{\"error\"")))
					{
						Result = Result.Left(Result.Len() - 1) + FString::Printf(TEXT(",\"nodeSnap\":false,\"snapRet\":%s,\"realHit\":%s,\"node\":\"%s\",\"nodeAt\":{\"x\":%.1f,\"y\":%.1f,\"z\":%.1f},\"holoAt\":{\"x\":%.1f,\"y\":%.1f,\"z\":%.1f}}"),
							bSnap ? TEXT("true") : TEXT("false"), bRealNodeHit ? TEXT("true") : TEXT("false"), *BestNode->GetClass()->GetName(),
							BestNode->GetActorLocation().X / 100.0, BestNode->GetActorLocation().Y / 100.0, BestNode->GetActorLocation().Z / 100.0,
							HL.X / 100.0, HL.Y / 100.0, HL.Z / 100.0);
					}
					return;
				}
			}

			// Prefer a REAL engine trace hit (like the build gun's aim raycast): some
			// blueprint-side init logic only completes when it sees a fully populated
			// FHitResult (component, physics object, sweep data). Fall back to synthetic.
			FHitResult PlaceHit;
			const FVector TraceStart = Target + FVector(0, 0, 3000.0);
			const FVector TraceEnd = Target - FVector(0, 0, 5000.0);
			FCollisionQueryParams Params(FName(TEXT("McpBuildTrace")));
			bool bRealHit = false;
			for (ECollisionChannel Ch : { ECC_Visibility, ECC_WorldStatic, ECC_GameTraceChannel1 })
			{
				if (World->LineTraceSingleByChannel(PlaceHit, TraceStart, TraceEnd, Ch, Params))
				{
					bRealHit = true;
					break;
				}
			}

			// One placement pass: game code does snapping, grid alignment and ground adjust.
			if (bRealHit)
			{
				H->UpdateHologramPlacement(PlaceHit);
			}
			else
			{
				H->UpdateHologramPlacement(MakePointHit(Target, nullptr, FVector::UpVector));
			}

			// Apply the requested yaw through the build gun's own rotation input.
			const float CurYaw = H->GetActorRotation().Yaw;
			const int32 YawDiff = FMath::RoundToInt(FMath::UnwindDegrees(Yaw - CurYaw));
			if (YawDiff != 0)
			{
				H->ScrollRotate(YawDiff, 1);
			}
			// A water pump only turns when it is placed again with its new rotation.
			if (bRealHit && H->IsA(AFGResourceExtractorHologram::StaticClass()))
			{
				H->SetScrollRotateValue(FMath::RoundToInt32(Yaw));
				H->UpdateHologramPlacement(PlaceHit);
			}

			// flat_z: force the hologram onto one absolute plane (level floors regardless of terrain).
			if (bFlat)
			{
				const FVector FlatLoc(Target.X, Target.Y, FlatZ * 100.0);
				H->SetHologramLocationAndRotation(MakePointHit(FlatLoc, nullptr, FVector::UpVector));
				H->SetActorLocation(FlatLoc);
			}

			// Conveyor/pipeline attachments (splitters, mergers) must snap onto an existing
			// line: reproduce the build gun's snap so vanilla "must be built on ..." rules pass.
			if (H->IsA(AFGConveyorAttachmentHologram::StaticClass()) || H->IsA(AFGPipelineAttachmentHologram::StaticClass()))
			{
				AFGBuildable* BestLine = nullptr;
				double BestD = 1e9;
				for (AActor* A : World->GetCurrentLevel()->Actors)
				{
					AFGBuildable* B = Cast<AFGBuildable>(A);
					if (!B) continue;
					const FString BName = B->GetClass()->GetName();
					if (!BName.Contains(TEXT("Belt")) && !BName.Contains(TEXT("Pipeline")) && !BName.Contains(TEXT("Pipe"))) continue;
					FVector Sum = FVector::ZeroVector; int32 N = 0;
					TArray<UFGFactoryConnectionComponent*> Comps;
					B->GetComponents(Comps);
					for (UFGFactoryConnectionComponent* C : Comps) { if (C) { Sum += C->GetComponentLocation(); ++N; } }
					if (!N) continue;
					const double D = FVector::DistSquared(Sum / N, Target);
					if (D < BestD) { BestD = D; BestLine = B; }
				}
				if (BestLine && BestD < 3600.0) // within 36 m of a line
				{
					// Hit straight at the middle of the line, carrying one of its real
					// primitive components: IsValidHitResult only accepts conveyor hits.
					FVector LineMid = FVector::ZeroVector; int32 N = 0;
					TArray<UFGFactoryConnectionComponent*> CompsL;
					BestLine->GetComponents(CompsL);
					for (UFGFactoryConnectionComponent* C : CompsL) { if (C) { LineMid += C->GetComponentLocation(); ++N; } }
					LineMid /= N;
					FHitResult SnapHit = MakePointHit(LineMid, BestLine, -FVector::UpVector);
					for (UActorComponent* Cc : BestLine->GetComponents())
					{
						if (UPrimitiveComponent* P = Cast<UPrimitiveComponent>(Cc)) { SnapHit.Component = P; break; }
					}
					H->PreHologramPlacement(SnapHit, false);
					H->TryUpgrade(SnapHit);          // upgrade path: replace line segment with attachment
					H->TrySnapToActor(SnapHit);      // plain snap onto the line
					H->UpdateHologramPlacement(SnapHit);
				}
			}

			Result = FinishHoloBuild(H, World, TEXT("build"), bDry);
			if (Result.StartsWith(TEXT("{\"built\"")))
			{
				Result = Result.Left(Result.Len() - 1) + FString::Printf(TEXT(",\"product\":\"%s\"}"), *ProductName);
			}
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	UFGFactoryConnectionComponent* FindConnectorNear(UWorld* World, const FVector& P, double RadiusUU, bool bWantOutput, FString& OutInfo)
	{
		UFGFactoryConnectionComponent* Best = nullptr;
		float BestDist = 1e30f;
		for (TActorIterator<AFGBuildable> It(World); It; ++It)
		{
			if (!*It || !IsValid(*It) || (*It)->IsValidLowLevelFast(true) == false) continue;
			AFGBuildable* B = *It;
			if (!B || !IsValid(B) || B->IsValidLowLevelFast(true) == false) continue;
			TArray<UFGFactoryConnectionComponent*> Comps;
			B->GetComponents<UFGFactoryConnectionComponent>(Comps);
			for (UFGFactoryConnectionComponent* C : Comps)
			{
				if (!C) continue;
				const bool bOut = C->GetDirection() == EFactoryConnectionDirection::FCD_OUTPUT;
				if (bOut != bWantOutput) continue;
				const float D = FVector::Dist(C->GetComponentLocation(), P);
				if (D > RadiusUU || D >= BestDist) continue;
				Best = C;
				BestDist = D;
			}
		}
		if (Best)
		{
			AFGBuildable* Owner = Best->GetOuterBuildable();
			OutInfo = FString::Printf(TEXT("{\"class\":\"%s\",\"distance_m\":%.1f,\"connected\":%s}"),
				Owner ? *Owner->GetClass()->GetName() : TEXT("?"),
				BestDist / 100.0,
				Best->IsConnected() ? TEXT("true") : TEXT("false"));
		}
		return Best;
	}

	// Where a pipe can join, in meters, and the way it faces.
	TSharedRef<FJsonObject> PipePort(const UFGPipeConnectionComponent* C)
	{
		TSharedRef<FJsonObject> J = MakeShared<FJsonObject>();
		const FVector P = C->GetComponentLocation() / 100, N = C->GetConnectorNormal();
		const EPipeConnectionType Type = C->GetPipeConnectionType();
		J->SetStringField(TEXT("class"), C->GetOwner() ? C->GetOwner()->GetClass()->GetName() : FString());
		J->SetStringField(TEXT("type"), Type == EPipeConnectionType::PCT_CONSUMER ? TEXT("in") : Type == EPipeConnectionType::PCT_PRODUCER ? TEXT("out") : TEXT("any"));
		J->SetNumberField(TEXT("x"), P.X);
		J->SetNumberField(TEXT("y"), P.Y);
		J->SetNumberField(TEXT("z"), P.Z);
		J->SetNumberField(TEXT("nx"), N.X);
		J->SetNumberField(TEXT("ny"), N.Y);
		J->SetNumberField(TEXT("nz"), N.Z);
		J->SetBoolField(TEXT("connected"), C->IsConnected());
		return J;
	}

	UFGPipeConnectionComponent* FindPipePort(UWorld* World, const FVector& P, double Radius)
	{
		UFGPipeConnectionComponent* Best = nullptr;
		double BestDist = Radius;
		for (TActorIterator<AFGBuildable> It(World); It; ++It)
		{
			if (!IsValid(*It)) continue;
			TArray<UFGPipeConnectionComponent*> Comps;
			It->GetComponents<UFGPipeConnectionComponent>(Comps);
			for (UFGPipeConnectionComponent* C : Comps)
			{
				if (!C || C->IsConnected() || C->IsSnappingToDisallowed() || C->GetPipeConnectionType() == EPipeConnectionType::PCT_SNAP_ONLY) continue;
				const double D = FVector::Dist(C->GetComponentLocation(), P);
				if (D > BestDist) continue;
				Best = C;
				BestDist = D;
			}
		}
		return Best;
	}

	// Opens the pipe hologram's own path, which only its subclasses can read.
	struct FPipeOpener : AFGPipelineHologram
	{
		static TArray<FSplinePointData> Points(AFGPipelineHologram* H) { return (H->*(&FPipeOpener::GetSplineData))(); }
	};

	// A pipe for fluids: query, from {x,y,z}, to {x,y,z}. An end within snap_m of a free port joins it.
	FMcpToolResult ToolBuildPipe(const TSharedPtr<FJsonObject>& Args)
	{
		FString Query = TEXT("Desc_Pipeline_C"), Mode;
		Args->TryGetStringField(TEXT("query"), Query);
		Args->TryGetStringField(TEXT("mode"), Mode);
		double Snap = 1;
		Args->TryGetNumberField(TEXT("snap_m"), Snap);
		bool bDry = false, bOk = true;
		Args->TryGetBoolField(TEXT("dry_run"), bDry);
		FVector Ends[2] = {FVector::ZeroVector, FVector::ZeroVector};
		for (int32 i = 0; i < 2; ++i)
		{
			const TSharedPtr<FJsonObject>* O = nullptr;
			bOk = bOk && Args->TryGetObjectField(i ? TEXT("to") : TEXT("from"), O) && (*O)->TryGetNumberField(TEXT("x"), Ends[i].X) &&
				(*O)->TryGetNumberField(TEXT("y"), Ends[i].Y) && (*O)->TryGetNumberField(TEXT("z"), Ends[i].Z);
			Ends[i] *= 100;
		}
		if (!bOk) return {true, TEXT("{\"error\":\"arguments from {x,y,z} and to {x,y,z} (meters) required\"}")};
		UWorld* World = GetGameWorld();
		if (!World) return {true, TEXT("{\"error\":\"no active game world\"}")};
		FString Result;
		RunOnGameThread([&]()
		{
			TSubclassOf<UFGRecipe> Recipe;
			FString Product;
			TArray<FString> Near;
			APlayerController* PC = World->GetFirstPlayerController();
			AFGCharacterPlayer* Char = PC ? Cast<AFGCharacterPlayer>(PC->GetPawn()) : nullptr;
			if (!Char || !ResolveBuildRecipe(Query, Recipe, Product, Near))
			{
				Result = TEXT("{\"error\":\"no such pipe, or no player\"}");
				return;
			}
			UFGPipeConnectionComponent* Ports[2] = {nullptr, nullptr};
			FHitResult Hits[2];
			for (int32 i = 0; i < 2; ++i)
			{
				Ports[i] = Snap > 0 ? FindPipePort(World, Ends[i], Snap * 100) : nullptr;
				if (i && Ports[1] == Ports[0]) Ports[1] = nullptr;
				Hits[i] = Ports[i] ? MakePointHit(Ports[i]->GetComponentLocation(), Cast<AFGBuildable>(Ports[i]->GetOwner()), Ports[i]->GetConnectorNormal())
					: MakePointHit(Ends[i], nullptr, FVector::UpVector);
			}
			AFGPipelineHologram* H = Cast<AFGPipelineHologram>(AFGHologram::SpawnHologramFromRecipe(Recipe, Char, Hits[0].Location, Char));
			if (!H)
			{
				Result = TEXT("{\"error\":\"this is not a pipe\"}");
				return;
			}
			if (!H->HasActorBegunPlay()) H->DispatchBeginPlay();
			if (!Mode.IsEmpty())
			{
				const FName Name(Mode == TEXT("straight") ? TEXT("mBuildModeStraight") : Mode == TEXT("curve") ? TEXT("mBuildModeCurve") : Mode == TEXT("rise") ? TEXT("mBuildModeHorzToVert") : TEXT("mBuildModeAuto2D"));
				FClassProperty* Property = FindFProperty<FClassProperty>(AFGPipelineHologram::StaticClass(), Name);
				if (UClass* Class = Property ? Cast<UClass>(Property->GetObjectPropertyValue_InContainer(H)) : nullptr) H->SetBuildModeOverride(Class);
			}
			// Click the start once, then keep aiming at the end until the game calls the pipe finished.
			H->UpdateHologramPlacement(Hits[0]);
			bool bDone = H->DoMultiStepPlacement(true);
			for (int32 i = 0; i < 30 && !bDone; ++i)
			{
				H->UpdateHologramPlacement(Hits[1]);
				H->Tick(0.05f);
				bDone = H->DoMultiStepPlacement(true);
			}
			FString Path;
			for (const FSplinePointData& Point : FPipeOpener::Points(H))
			{
				const FVector P = H->GetActorTransform().TransformPosition(Point.Location) / 100;
				Path += FString::Printf(TEXT("%s[%.2f,%.2f,%.2f]"), Path.IsEmpty() ? TEXT("") : TEXT(","), P.X, P.Y, P.Z);
			}
			if (!bDone && !bDry)
			{
				Result = FString::Printf(TEXT("{\"error\":\"pipe placement did not complete\",\"reasons\":\"%s\",\"path\":[%s]}"), *HoloDisqualifierText(H), *Path);
				H->Destroy();
				return;
			}
			Result = FinishHoloBuild(H, World, TEXT("pipe"), bDry);
			FString Joined;
			for (int32 i = 0; i < 2; ++i)
			{
				Joined += FString::Printf(TEXT(",\"%s\":%s"), i ? TEXT("to") : TEXT("from"), Ports[i] ? *FinishJson(PipePort(Ports[i])) : TEXT("null"));
			}
			Result = Result.LeftChop(1) + FString::Printf(TEXT(",\"path\":[%s]%s}"), *Path, *Joined);
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	FMcpToolResult ToolDismantle(const TSharedPtr<FJsonObject>& Args)
	{
		double X = 0, Y = 0, Z = 0;
		if (!Args->TryGetNumberField(TEXT("x"), X) || !Args->TryGetNumberField(TEXT("y"), Y) || !Args->TryGetNumberField(TEXT("z"), Z))
		{
			return {true, TEXT("{\"error\":\"arguments x,y,z (meters) required\"}")};
		}
		double Radius = 30.0;
		Args->TryGetNumberField(TEXT("radius_m"), Radius);
		FString NameFilter;
		Args->TryGetStringField(TEXT("name"), NameFilter);
		bool bApply = true;
		Args->TryGetBoolField(TEXT("apply"), bApply);
		bool bForce = false;
		Args->TryGetBoolField(TEXT("force"), bForce);

		UWorld* World = GetGameWorld();
		if (!World)
		{
			return {true, TEXT("{\"error\":\"no active game world\"}")};
		}
		FString Result;
		RunOnGameThread([&World, X, Y, Z, Radius, &NameFilter, bApply, bForce, &Result]()
		{
			const FVector Center(X * 100.0, Y * 100.0, Z * 100.0);
			const FString F = LowerUnicode(NameFilter);
			AFGBuildable* Target = nullptr;
			float BestDist = TNumericLimits<float>::Max();
			for (TActorIterator<AFGBuildable> It(World); It; ++It)
			{
				if (!*It || !IsValid(*It) || (*It)->IsValidLowLevelFast(true) == false) continue;
				AFGBuildable* B = *It;
				if (!B || !IsValid(B) || B->IsValidLowLevelFast(true) == false) continue;
				if (!F.IsEmpty() && !LowerUnicode(B->GetClass()->GetName()).Contains(F)) continue;
				const float D = FVector::DistSquared(B->GetActorLocation(), Center);
				if (D > static_cast<float>(Radius * Radius) * 10000.0f) continue;
				if (D < BestDist)
				{
					BestDist = D;
					Target = B;
				}
			}
			if (!Target)
			{
				Result = TEXT("{\"error\":\"no buildable in radius\"}");
				return;
			}
			const FString Cls = Target->GetClass()->GetName();
			if (!bApply)
			{
				Result = FString::Printf(TEXT("{\"target\":\"%s\",\"distance_m\":%.1f,\"apply\":false}"), *Cls, FMath::Sqrt(BestDist) / 100.0);
				return;
			}
			// Interface C++ thunks (CanDismantle/Dismantle) crash due to header/game layout drift;
			// dispatch the BlueprintCallable events via reflection instead (resolved by the game itself).
			UFunction* DismantleFn = Target->FindFunction(FName(TEXT("Dismantle")));
			if (!DismantleFn)
			{
				Result = FString::Printf(TEXT("{\"error\":\"dismantle function not found\",\"class\":\"%s\"}"), *Cls);
				return;
			}
			// What the game would give back, including anything still inside.
			struct { TArray<FInventoryStack> Back; bool bNoCost; } Refund;
			UFGInventoryComponent* Inv = PlayerInventory(World);
			Refund.bNoCost = Inv && Inv->GetNoBuildCost();
			if (UFunction* RefundFn = Inv ? Target->FindFunction(FName(TEXT("GetDismantleRefund"))) : nullptr)
			{
				Target->ProcessEvent(RefundFn, &Refund);
			}
			Refund.Back.RemoveAll([](const FInventoryStack& Stack) { return !Stack.HasItems(); });
			if (Inv && !Inv->HasEnoughSpaceForStacks(Refund.Back))
			{
				Result = TEXT("{\"error\":\"inventory full\"}");
				return;
			}
			// Post-kill verification; optional force=true hard-destroys if the game's
			// Dismantle event leaves the actor alive (skips refunds).
			Target->ProcessEvent(DismantleFn, nullptr);
			bool bDead = !IsValid(Target) || Target->IsValidLowLevelFast(true) == false;
			if (!bDead && bForce)
			{
				Target->K2_DestroyActor();
				bDead = !IsValid(Target) || Target->IsValidLowLevelFast(true) == false;
			}
			if (Refund.Back.Num()) Inv->AddStacks(Refund.Back);
			Result = FString::Printf(TEXT("{\"dismantled\":\"%s\",\"gone\":%s}"), *Cls, bDead ? TEXT("true") : TEXT("false"));
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	FMcpToolResult ToolBuildMany(const TSharedPtr<FJsonObject>& Args)
	{
		const TArray<TSharedPtr<FJsonValue>>* Items = nullptr;
		if (!Args->TryGetArrayField(TEXT("items"), Items) || !Items || Items->IsEmpty())
		{
			return {true, TEXT("{\"error\":\"items[] required\"}")};
		}
		FString Results;
		int32 Built = 0, Failed = 0, N = 0;
		for (const TSharedPtr<FJsonValue>& V : *Items)
		{
			const TSharedPtr<FJsonObject>* IO = nullptr;
			if (!V->TryGetObject(IO) || !IO || !(*IO).IsValid()) continue;
			FMcpToolResult R = ToolBuild(*IO);
			++N;
			if (R.Text.Contains(TEXT("\"built\"")) || R.Text.Contains(TEXT("\"valid\":true"))) ++Built; else ++Failed;
			if (!Results.IsEmpty()) Results += TEXT(",");
			Results += R.Text;
		}
		return {false, FString::Printf(TEXT("{\"requested\":%d,\"processed\":%d,\"built\":%d,\"failed\":%d,\"results\":[%s]}"),
			Items->Num(), N, Built, Failed, *Results)};
	}

	FMcpToolResult ToolBuildBelt(const TSharedPtr<FJsonObject>& Args)
	{
		double FX = 0, FY = 0, FZ = 0, TX = 0, TY = 0, TZ = 0;
		if (!Args->TryGetNumberField(TEXT("from_x"), FX) || !Args->TryGetNumberField(TEXT("from_y"), FY) || !Args->TryGetNumberField(TEXT("from_z"), FZ) ||
			!Args->TryGetNumberField(TEXT("to_x"), TX) || !Args->TryGetNumberField(TEXT("to_y"), TY) || !Args->TryGetNumberField(TEXT("to_z"), TZ))
		{
			return {true, TEXT("{\"error\":\"from_x,from_y,from_z,to_x,to_y,to_z (meters) required\"}")};
		}
		double Radius = 6.0;
		Args->TryGetNumberField(TEXT("radius_m"), Radius);
		FString BeltQuery = TEXT("Conveyor Belt Mk1");
		Args->TryGetStringField(TEXT("query"), BeltQuery);
		// mode: "straight" (orthogonal, only 90-degree corners) or "curve" (free spline),
		// mirroring the in-game build-mode toggle. via: intermediate anchor points [m].
		FString BeltMode;
		Args->TryGetStringField(TEXT("mode"), BeltMode);
		int32 MaxSteps = 10;
		Args->TryGetNumberField(TEXT("max_steps"), MaxSteps);
		MaxSteps = FMath::Clamp(MaxSteps, 1, 40);
		bool DryRun = false;
		const bool bDry = Args->TryGetBoolField(TEXT("dry_run"), DryRun) && DryRun;
		TArray<FVector> ViaPts;
		if (const TArray<TSharedPtr<FJsonValue>>* ViaArr = nullptr; Args->TryGetArrayField(TEXT("via"), ViaArr))
		{
			for (const TSharedPtr<FJsonValue>& V : *ViaArr)
			{
				const TSharedPtr<FJsonObject>* VO = nullptr;
				if (!V->TryGetObject(VO) || !VO) continue;
				double vx = 0, vy = 0, vz = 0;
				(*VO)->TryGetNumberField(TEXT("x"), vx);
				(*VO)->TryGetNumberField(TEXT("y"), vy);
				(*VO)->TryGetNumberField(TEXT("z"), vz);
				ViaPts.Add(FVector(vx * 100.0, vy * 100.0, vz * 100.0));
			}
		}

		UWorld* World = GetGameWorld();
		if (!World)
		{
			return {true, TEXT("{\"error\":\"no active game world\"}")};
		}
		FString Result;
		RunOnGameThread([&World, FX, FY, FZ, TX, TY, TZ, Radius, &BeltQuery, &BeltMode, MaxSteps, bDry, DryRun, &ViaPts, &Result]()
		{
			const FVector A(FX * 100.0, FY * 100.0, FZ * 100.0);
			const FVector B(TX * 100.0, TY * 100.0, TZ * 100.0);
			FString AInfo, BInfo;
			UFGFactoryConnectionComponent* OutConn = FindConnectorNear(World, A, Radius * 100.0, true, AInfo);
			UFGFactoryConnectionComponent* InConn = FindConnectorNear(World, B, Radius * 100.0, false, BInfo);
			const bool bFreeEnd = (OutConn != nullptr) && (InConn == nullptr);
			if (!OutConn || (!InConn && !bFreeEnd))
			{
				Result = FString::Printf(TEXT("{\"error\":\"connector not found\",\"fromOutput\":%s,\"toInput\":%s}"),
					OutConn ? *AInfo : TEXT("null"), InConn ? *BInfo : TEXT("null"));
				return;
			}

			TSubclassOf<UFGRecipe> Recipe = nullptr;
			FString ProductName;
			TArray<FString> Near;
			if (!ResolveBuildRecipe(BeltQuery, Recipe, ProductName, Near))
			{
				FString List;
				for (const FString& N : Near) { List += N + TEXT("; "); }
				Result = FString::Printf(TEXT("{\"error\":\"no belt recipe matched\",\"nearMatches\":[\"%s\"]}"), *List);
				return;
			}

			APlayerController* PC = World->GetFirstPlayerController();
			AFGCharacterPlayer* Char = PC ? Cast<AFGCharacterPlayer>(PC->GetPawn()) : nullptr;
			if (!Char)
			{
				for (TActorIterator<AFGCharacterPlayer> PIt(World); PIt; ++PIt)
				{
					if (*PIt && IsValid(*PIt)) { Char = *PIt; break; }
				}
			}

			const FVector P0 = OutConn->GetComponentLocation();
			AFGHologram* H = AFGHologram::SpawnHologramFromRecipe(Recipe, Char ? (AActor*)Char : (AActor*)World->GetWorldSettings(), P0, Char);
			if (!H)
			{
				Result = FString::Printf(TEXT("{\"error\":\"belt hologram spawn failed for recipe %s\"}"), *Recipe->GetName());
				return;
			}
			if (!H->HasActorBegunPlay())
			{
				H->DispatchBeginPlay();
			}

			const FHitResult HitFrom = MakePointHit(P0, OutConn->GetOuterBuildable(), OutConn->GetForwardVector());
			const FHitResult HitTo = InConn
				? MakePointHit(InConn->GetComponentLocation(), InConn->GetOuterBuildable(), InConn->GetForwardVector())
				: MakePointHit(B, nullptr, FVector(0.f, 0.f, 1.f));

			// Native build modes: read mBuildModeStraight / mBuildModeCurve off the
			// hologram (blueprint classes, names not hardcoded) and override.
			FString ModeNote;
			if (!BeltMode.IsEmpty())
			{
				const bool bCurve = BeltMode.Equals(TEXT("curve"), ESearchCase::IgnoreCase);
				const FName PropName(bCurve ? TEXT("mBuildModeCurve") : TEXT("mBuildModeStraight"));
				UClass* ModeCls = nullptr;
				for (UClass* C = H->GetClass(); C && !ModeCls; C = C->GetSuperClass())
				{
					if (FClassProperty* CP = FindFProperty<FClassProperty>(C, PropName))
					{
						ModeCls = Cast<UClass>(CP->GetObjectPropertyValue_InContainer(H));
					}
				}
				if (ModeCls)
				{
					H->SetBuildModeOverride(ModeCls);
					ModeNote = bCurve ? TEXT("curve") : TEXT("straight");
				}
				else
				{
					ModeNote = FString::Printf(TEXT("mode '%s' unavailable"), *BeltMode);
				}
			}

			// Simulate the player: aim at the output connector (hologram snaps), click,
			// then keep aiming at the input connector and clicking until the spline
			// hologram reports its placement as finished. The game routes the spline
			// (bends, inclines, support poles) and connects both ends in Construct.
			H->UpdateHologramPlacement(HitFrom);
			for (const FVector& VP : ViaPts)
			{
				H->UpdateHologramPlacement(MakePointHit(VP, nullptr, FVector(0.f, 0.f, 1.f)));
				H->DoMultiStepPlacement(true);
			}
			bool bDone = false;
			for (int32 i = 0; i < MaxSteps && !bDone; ++i)
			{
				if (H->DoMultiStepPlacement(true))
				{
					bDone = true;
					break;
				}
				H->UpdateHologramPlacement(HitTo);
				// Same trick as FinishHoloBuild: the game keeps FGCDInitializing on
				// the list until the hologram ticks a few times; pump its Tick() so
				// multi-step placement can actually finish within one synchronous call.
				if (!H->HasActorBegunPlay())
				{
					H->DispatchBeginPlay();
				}
				for (int32 t = 0; t < 20 && !bDone; ++t)
				{
					H->Tick(0.05f);
					if (H->DoMultiStepPlacement(true))
					{
						bDone = true;
						break;
					}
					H->UpdateHologramPlacement(HitTo);
				}
			}
			if (!bDone)
			{
				// Dry-run parity: if the only remaining disqualifiers are init/soft,
				// let FinishHoloBuild's dry path report validity instead of failing.
				bool bSoftOnly = true;
				TArray<TSubclassOf<UFGConstructDisqualifier>> DqBelt;
				H->GetConstructDisqualifiers(DqBelt);
				for (TSubclassOf<UFGConstructDisqualifier> D : DqBelt)
				{
					if (!D || !(LowerUnicode(D->GetName()).Contains(TEXT("initializing")) || UFGConstructDisqualifier::GetIsSoftDisqualifier(D)))
					{
						bSoftOnly = false;
						break;
					}
				}
				if (!(bDry && bSoftOnly))
				{
					const FString Dq = HoloDisqualifierText(H);
					H->Destroy();
					Result = FString::Printf(TEXT("{\"error\":\"belt placement did not complete\",\"reasons\":\"%s\"}"), *Dq);
					return;
				}
			}

			Result = FinishHoloBuild(H, World, TEXT("build_belt"), bDry);
			if (Result.StartsWith(TEXT("{\"built\"")))
			{
				Result = Result.Left(Result.Len() - 1) + FString::Printf(TEXT(",\"product\":\"%s\",\"from\":%s,\"to\":%s%s}"), *ProductName, *AInfo, BInfo.IsEmpty() ? TEXT("null") : *BInfo, ModeNote.IsEmpty() ? TEXT("") : *FString::Printf(TEXT(",\"mode\":\"%s\""), *ModeNote));
			}
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	// Clear the plants that stand in some places, the way a chainsaw does, and keep what they give.
	// areas: [{x,y,low,high,half}], squares of half meters to each side, between two heights.
	FMcpToolResult ToolClearPlants(const TSharedPtr<FJsonObject>& Args)
	{
		bool bDry = false;
		Args->TryGetBoolField(TEXT("dry_run"), bDry);
		TArray<FBox> Areas;
		const TArray<TSharedPtr<FJsonValue>>* List = nullptr;
		if (Args->TryGetArrayField(TEXT("areas"), List))
		{
			for (const TSharedPtr<FJsonValue>& V : *List)
			{
				const TSharedPtr<FJsonObject>* O = nullptr;
				double X = 0, Y = 0, Low = 0, High = 0, Half = 4;
				if (!V->TryGetObject(O) || !(*O)->TryGetNumberField(TEXT("x"), X) || !(*O)->TryGetNumberField(TEXT("y"), Y) ||
					!(*O)->TryGetNumberField(TEXT("low"), Low) || !(*O)->TryGetNumberField(TEXT("high"), High) || High < Low) continue;
				(*O)->TryGetNumberField(TEXT("half"), Half);
				Half = FMath::Clamp(Half, 0.5, 20.0);
				Areas.Add(FBox(FVector(X - Half, Y - Half, Low) * 100, FVector(X + Half, Y + Half, High) * 100));
			}
		}
		if (Areas.IsEmpty() || Areas.Num() > 1000)
		{
			return {true, TEXT("{\"error\":\"argument areas (1 to 1000) required\"}")};
		}
		UWorld* World = GetGameWorld();
		if (!World) return {true, TEXT("{\"error\":\"no active game world\"}")};
		FString Result;
		RunOnGameThread([&World, bDry, &Areas, &Result]()
		{
			AFGFoliageRemovalSubsystem* Plants = AFGFoliageRemovalSubsystem::Get(World);
			if (!Plants || World->GetNetMode() == NM_Client)
			{
				Result = TEXT("{\"error\":\"Only the host of this world can clear plants.\"}");
				return;
			}
			TMap<UHierarchicalInstancedStaticMeshComponent*, TSet<int32>> Found;
			for (const FBox& Area : Areas)
			{
				// Large trees reach into an area from further away.
				TMap<UHierarchicalInstancedStaticMeshComponent*, TArray<int32>> Near;
				Plants->GetFoliageWithinRadius(Area.GetCenter(), Area.GetExtent().Size() + 2500, Near);
				for (const auto& [Group, Ids] : Near)
				{
					if (!PlantData(Group) || !AFGFoliageRemovalSubsystem::IsRemovable(Plants->GetFoliageType(Group))) continue;
					const FBox Shape = Group->GetStaticMesh()->GetBoundingBox();
					for (const int32 Id : Ids)
					{
						FTransform At;
						if (!Group->GetInstanceTransform(Id, At, true)) continue;
						// The outer leaves may overlap a little.
						FBox Plant = Shape.TransformBy(At);
						const FVector Trim = Plant.GetExtent() * FVector(0.3, 0.3, 0);
						if (Plant.ExpandBy(-Trim).Intersect(Area)) Found.FindOrAdd(Group).Add(Id);
					}
				}
			}
			APlayerController* PC = World->GetFirstPlayerController();
			UFGInventoryComponent* Inv = PlayerInventory(World);
			int32 Trees = 0, Others = 0, Left = 0;
			TMap<FString, int32> Kept;
			for (const auto& [Group, Ids] : Found)
			{
				const UFGFoliageResourceUserData* Data = PlantData(Group);
				const int32 Count = Ids.Num();
				if (!bDry && !Plants->RemoveFoliageInstances(PC, Group, Ids.Array()))
				{
					Left += Count;
					continue;
				}
				(Data->GetEffectCategory() == PET_Tree ? Trees : Others) += Count;
				if (bDry || !Inv) continue;
				for (const FItemDropWithChance& Item : Data->GetPickupItems())
				{
					int32 Gain = 0;
					for (int32 i = 0; i < Count; ++i)
					{
						const uint32 Seed = FMath::Rand();
						if (Item.ShouldDrop(Seed)) Gain += Item.Drop.GetRandomItemAmount(Seed);
					}
					if (!Gain || !Item.Drop.ItemClass) continue;
					// Keep some room in the inventory, because building needs it too.
					const int32 Size = UFGItemDescriptor::GetStackSize(Item.Drop.ItemClass);
					while (Gain > 0)
					{
						int32 Free = 0;
						for (int32 i = 0; i < Inv->GetSizeLinear(); ++i) Free += Inv->IsIndexEmpty(i) ? 1 : 0;
						if (Free <= 5) break;
						const int32 Added = Inv->AddStack(FInventoryStack(FMath::Min(Gain, Size), Item.Drop.ItemClass), true);
						if (Added <= 0) break;
						Gain -= Added;
						Kept.FindOrAdd(UFGItemDescriptor::GetItemName(Item.Drop.ItemClass).ToString()) += Added;
					}
				}
			}
			FString Items;
			for (const auto& [Name, Count] : Kept)
			{
				Items += FString::Printf(TEXT("%s{\"item\":\"%s\",\"count\":%d}"), Items.IsEmpty() ? TEXT("") : TEXT(","), *Name, Count);
			}
			Result = FString::Printf(TEXT("{\"trees\":%d,\"others\":%d,\"left\":%d,\"kept\":[%s]}"), Trees, Others, Left, *Items);
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	// The finished plate around a lift or pipe that goes through a floor: query, x,y, z of the floor's top.
	FMcpToolResult ToolBuildFloorHole(const TSharedPtr<FJsonObject>& Args)
	{
		FString Query = TEXT("Desc_FoundationPassthrough_Lift_C");
		Args->TryGetStringField(TEXT("query"), Query);
		FVector At = FVector::ZeroVector;
		double Yaw = 0;
		bool bDry = false;
		if (!Args->TryGetNumberField(TEXT("x"), At.X) || !Args->TryGetNumberField(TEXT("y"), At.Y) || !Args->TryGetNumberField(TEXT("z"), At.Z))
		{
			return {true, TEXT("{\"error\":\"arguments x,y and z of the floor's top (meters) required\"}")};
		}
		Args->TryGetNumberField(TEXT("yaw"), Yaw);
		Args->TryGetBoolField(TEXT("dry_run"), bDry);
		At *= 100;
		UWorld* World = GetGameWorld();
		if (!World) return {true, TEXT("{\"error\":\"no active game world\"}")};
		FString Result;
		RunOnGameThread([&]()
		{
			TSubclassOf<UFGRecipe> Recipe;
			FString Product;
			TArray<FString> Near;
			APlayerController* PC = World->GetFirstPlayerController();
			AFGCharacterPlayer* Char = PC ? Cast<AFGCharacterPlayer>(PC->GetPawn()) : nullptr;
			if (!Char || !ResolveBuildRecipe(Query, Recipe, Product, Near))
			{
				Result = TEXT("{\"error\":\"no such floor hole, or no player\"}");
				return;
			}
			FHitResult Hit;
			FCollisionQueryParams Params(FName(TEXT("BeltlineFloor")));
			if (!World->LineTraceSingleByChannel(Hit, At + FVector(0, 0, 40), At - FVector(0, 0, 40), ECC_Visibility, Params))
			{
				Result = TEXT("{\"error\":\"no floor here\"}");
				return;
			}
			// Floors are stored without an actor. Wake this one up, as aiming at it does.
			AFGBuildable* Floor = Cast<AFGBuildable>(Hit.GetActor());
			if (!Floor)
			{
				FInstanceHandle Handle;
				FLightweightBuildableInstanceRef Stored;
				AAbstractInstanceManager* Instances = AAbstractInstanceManager::GetInstanceManager(World);
				if (Instances && Instances->ResolveHit(Hit, Handle) && AFGLightweightBuildableSubsystem::ResolveLightweightInstance(Handle, Stored))
				{
					Floor = Stored.SpawnTemporaryBuildable();
				}
			}
			const bool bFoundation = Cast<AFGBuildableFoundation>(Floor) != nullptr;
			const FString Name = Floor ? Floor->GetClass()->GetName() : TEXT("none");
			if (!Floor)
			{
				Result = TEXT("{\"error\":\"this is not a built floor\"}");
				return;
			}
			AFGHologram* H = AFGHologram::SpawnHologramFromRecipe(Recipe, Char, At, Char);
			if (!Cast<AFGPassthroughHologram>(H))
			{
				if (H) H->Destroy();
				Result = TEXT("{\"error\":\"this is not a floor hole\"}");
				return;
			}
			if (!H->HasActorBegunPlay()) H->DispatchBeginPlay();
			FHitResult Aim = Hit;
			Aim.HitObjectHandle = FActorInstanceHandle(Floor);
			Aim.Location = Aim.ImpactPoint = FVector(At.X, At.Y, Hit.ImpactPoint.Z);
			H->SetScrollRotateValue(FMath::RoundToInt32(Yaw));
			H->UpdateHologramPlacement(Aim);
			const FVector Snapped = H->GetActorLocation();
			FFloatProperty* Thick = FindFProperty<FFloatProperty>(AFGPassthroughHologram::StaticClass(), TEXT("mSnappedBuildingThickness"));
			const float Depth = Thick ? Thick->GetPropertyValue_InContainer(H) : 0;
			Result = FinishHoloBuild(H, World, TEXT("floor hole"), bDry);
			Result = Result.LeftChop(1) + FString::Printf(TEXT(",\"floor\":\"%s\",\"foundation\":%s,\"thickness\":%.2f,\"snapped\":{\"x\":%.2f,\"y\":%.2f,\"z\":%.2f}}"), *Name, bFoundation ? TEXT("true") : TEXT("false"), Depth / 100, Snapped.X / 100, Snapped.Y / 100, Snapped.Z / 100);
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	// A glass wall on a curve: x,y of the centre, z of the foot, radius, from_deg, to_deg, height (meters).
	FMcpToolResult ToolBuildCurvedGlass(const TSharedPtr<FJsonObject>& Args)
	{
		double X = 0, Y = 0, Z = 0, Radius = 0, From = 0, To = 0, Height = 0;
		if (!Args->TryGetNumberField(TEXT("x"), X) || !Args->TryGetNumberField(TEXT("y"), Y) || !Args->TryGetNumberField(TEXT("z"), Z) ||
			!Args->TryGetNumberField(TEXT("radius"), Radius) || !Args->TryGetNumberField(TEXT("from_deg"), From) ||
			!Args->TryGetNumberField(TEXT("to_deg"), To) || !Args->TryGetNumberField(TEXT("height"), Height))
		{
			return {true, TEXT("{\"error\":\"arguments x,y,z,radius,from_deg,to_deg,height required\"}")};
		}
		if (Radius < 1 || Radius > 500 || To - From < 1 || To - From > 180 || Height < .5 || Height > 50)
		{
			return {true, TEXT("{\"error\":\"radius 1 to 500 m, 1 to 180 degrees and height 0.5 to 50 m\"}")};
		}
		FString GlassPath, FramePath;
		Args->TryGetStringField(TEXT("glass"), GlassPath);
		Args->TryGetStringField(TEXT("frame"), FramePath);
		UWorld* World = GetGameWorld();
		if (!World) return {true, TEXT("{\"error\":\"no active game world\"}")};
		FString Result;
		RunOnGameThread([&]()
		{
			AFGBuildableSubsystem* Buildables = AFGBuildableSubsystem::Get(World);
			if (!Buildables)
			{
				Result = TEXT("{\"error\":\"the world is not ready\"}");
				return;
			}
			const double Middle = (From + To) / 2, A = FMath::DegreesToRadians(Middle);
			const FTransform At(FRotator(0, Middle, 0), FVector(X + Radius * FMath::Cos(A), Y + Radius * FMath::Sin(A), Z) * 100);
			ABeltlineCurvedGlass* Glass = Cast<ABeltlineCurvedGlass>(Buildables->BeginSpawnBuildable(ABeltlineCurvedGlass::StaticClass(), At));
			if (!Glass)
			{
				Result = TEXT("{\"error\":\"the game did not make the glass\"}");
				return;
			}
			Glass->Radius = Radius * 100;
			Glass->Angle = To - From;
			Glass->Height = Height * 100;
			if (!GlassPath.IsEmpty()) Glass->GlassMaterial = GlassPath;
			if (!FramePath.IsEmpty()) Glass->FrameMaterial = FramePath;
			Glass->FinishSpawning(At);
			const FVector L = Glass->GetActorLocation();
			Result = FString::Printf(TEXT("{\"built\":\"%s\",\"at\":{\"x\":%.2f,\"y\":%.2f,\"z\":%.2f}}"), *Glass->GetClass()->GetName(), L.X / 100, L.Y / 100, L.Z / 100);
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	// Replaces glass walls with panes of the Modular Glass mod, in the same place and size. The old wall only
	// goes when the new pane fills the same space.
	FMcpToolResult ToolSwapGlass(const TSharedPtr<FJsonObject>& Args)
	{
		double X = 0, Y = 0, Z = 0, Radius = 0;
		if (!Args->TryGetNumberField(TEXT("x"), X) || !Args->TryGetNumberField(TEXT("y"), Y) || !Args->TryGetNumberField(TEXT("z"), Z) || !Args->TryGetNumberField(TEXT("radius_m"), Radius))
		{
			return {true, TEXT("{\"error\":\"arguments x,y,z,radius_m (meters) required\"}")};
		}
		int32 Limit = 20;
		Args->TryGetNumberField(TEXT("limit"), Limit);
		Limit = FMath::Clamp(Limit, 1, 50);
		bool bDry = false;
		Args->TryGetBoolField(TEXT("dry_run"), bDry);
		UWorld* World = GetGameWorld();
		if (!World) return {true, TEXT("{\"error\":\"no active game world\"}")};
		FString Result;
		RunOnGameThread([&]()
		{
			UClass* Flat = FindObject<UClass>(nullptr, TEXT("/Script/ModularGlass.Build_GlassFlat"));
			UClass* Curved = FindObject<UClass>(nullptr, TEXT("/Script/ModularGlass.Build_GlassCurved"));
			AFGBuildableSubsystem* Buildables = AFGBuildableSubsystem::Get(World);
			if (!Flat || !Curved || !Buildables)
			{
				Result = TEXT("{\"error\":\"this needs the Modular Glass mod\"}");
				return;
			}
			struct FOld { AFGBuildable* Wall; float Length, Height, Radius; };
			TArray<FOld> Found;
			const FRegexPattern Pattern(TEXT("^Build_Frame_Wall_(\\d+)x(\\d+)_Glass_C$"));
			for (TActorIterator<AFGBuildable> It(World); It; ++It)
			{
				if (!IsValid(*It) || FVector::Dist(It->GetActorLocation(), FVector(X, Y, Z) * 100) > Radius * 100) continue;
				if (const ABeltlineCurvedGlass* Old = Cast<ABeltlineCurvedGlass>(*It))
				{
					Found.Add({*It, FMath::DegreesToRadians(Old->Angle) * Old->Radius, Old->Height, Old->Radius});
					continue;
				}
				FRegexMatcher Match(Pattern, It->GetClass()->GetName());
				if (Match.FindNext()) Found.Add({*It, FCString::Atof(*Match.GetCaptureGroup(1)) * 100, FCString::Atof(*Match.GetCaptureGroup(2)) * 100, 0});
			}
			const auto Set = [](AActor* Actor, const TCHAR* Name, float Value)
			{
				if (const FFloatProperty* P = FindFProperty<FFloatProperty>(Actor->GetClass(), Name)) P->SetPropertyValue_InContainer(Actor, Value);
			};
			const auto Bounds = [](AActor* Actor)
			{
				FVector Middle, Half;
				Actor->GetActorBounds(true, Middle, Half);
				return FBox(Middle - Half, Middle + Half);
			};
			int32 Swapped = 0;
			FString Skipped;
			for (int32 i = 0; !bDry && i < FMath::Min(Limit, Found.Num()); ++i)
			{
				const FOld& Old = Found[i];
				const FTransform At = Old.Wall->GetActorTransform();
				const FBox Before = Bounds(Old.Wall);
				AFGBuildable* New = Buildables->BeginSpawnBuildable(Old.Radius > 0 ? Curved : Flat, At);
				if (!New) break;
				Set(New, TEXT("Length"), Old.Length);
				Set(New, TEXT("Height"), Old.Height);
				Set(New, TEXT("Radius"), Old.Radius);
				New->FinishSpawning(At);
				const FBox After = Bounds(New);
				const double Off = FMath::Max((Before.Min - After.Min).GetAbsMax(), (Before.Max - After.Max).GetAbsMax());
				UFunction* Dismantle = Old.Wall->FindFunction(FName(TEXT("Dismantle")));
				if (Off > 50 || !Dismantle)
				{
					New->Destroy();
					const FVector L = At.GetLocation() / 100;
					Skipped += FString::Printf(TEXT("%s{\"class\":\"%s\",\"x\":%.1f,\"y\":%.1f,\"z\":%.1f,\"off_m\":%.2f}"), Skipped.IsEmpty() ? TEXT("") : TEXT(","), *Old.Wall->GetClass()->GetName(), L.X, L.Y, L.Z, Off / 100);
					continue;
				}
				// The parts go into the new pane, so nothing comes back.
				Old.Wall->ProcessEvent(Dismantle, nullptr);
				++Swapped;
			}
			Result = FString::Printf(TEXT("{\"found\":%d,\"swapped\":%d,\"skipped\":[%s]}"), Found.Num(), Swapped, *Skipped);
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	// Opens the one protected step of the lift's hologram that we need.
	struct FLiftOpener : AFGConveyorLiftHologram
	{
		static void Directions(AFGConveyorLiftHologram* H) { (H->*(&FLiftOpener::UpdateConnectionDirections))(); }
	};

	// A conveyor lift: query, from {x,y,z,yaw} where parts go in, to {z,yaw} where they come out. An end
	// within snap_m of a free connector joins it. to above from goes up, below goes down.
	FMcpToolResult ToolBuildLift(const TSharedPtr<FJsonObject>& Args)
	{
		FString Query = TEXT("Desc_ConveyorLiftMk1_C");
		Args->TryGetStringField(TEXT("query"), Query);
		const TSharedPtr<FJsonObject>* F = nullptr;
		const TSharedPtr<FJsonObject>* T = nullptr;
		FVector A = FVector::ZeroVector;
		double TopZ = 0, YawA = 0, YawB = 0, Snap = 1;
		if (!Args->TryGetObjectField(TEXT("from"), F) || !Args->TryGetObjectField(TEXT("to"), T) || !(*F)->TryGetNumberField(TEXT("x"), A.X) ||
			!(*F)->TryGetNumberField(TEXT("y"), A.Y) || !(*F)->TryGetNumberField(TEXT("z"), A.Z) || !(*T)->TryGetNumberField(TEXT("z"), TopZ))
		{
			return {true, TEXT("{\"error\":\"arguments from {x,y,z,yaw} and to {z,yaw} (meters) required\"}")};
		}
		(*F)->TryGetNumberField(TEXT("yaw"), YawA);
		YawB = YawA;
		(*T)->TryGetNumberField(TEXT("yaw"), YawB);
		Args->TryGetNumberField(TEXT("snap_m"), Snap);
		bool bDry = false;
		Args->TryGetBoolField(TEXT("dry_run"), bDry);
		A *= 100;
		TopZ *= 100;
		if (FMath::Abs(TopZ - A.Z) < 200 || FMath::Abs(TopZ - A.Z) > 5000)
		{
			return {true, TEXT("{\"error\":\"a lift is 2 to 50 m high\"}")};
		}
		UWorld* World = GetGameWorld();
		if (!World) return {true, TEXT("{\"error\":\"no active game world\"}")};
		FString Result;
		RunOnGameThread([&]()
		{
			TSubclassOf<UFGRecipe> Recipe;
			FString Product;
			TArray<FString> Near;
			APlayerController* PC = World->GetFirstPlayerController();
			AFGCharacterPlayer* Char = PC ? Cast<AFGCharacterPlayer>(PC->GetPawn()) : nullptr;
			if (!Char || !ResolveBuildRecipe(Query, Recipe, Product, Near))
			{
				Result = TEXT("{\"error\":\"no such lift, or no player\"}");
				return;
			}
			FStructProperty* Top = FindFProperty<FStructProperty>(AFGConveyorLiftHologram::StaticClass(), TEXT("mTopTransform"));
			AFGConveyorLiftHologram* H = Cast<AFGConveyorLiftHologram>(AFGHologram::SpawnHologramFromRecipe(Recipe, Char, A, Char));
			if (!H || !Top)
			{
				if (H) H->Destroy();
				Result = TEXT("{\"error\":\"this is not a lift\"}");
				return;
			}
			if (!H->HasActorBegunPlay()) H->DispatchBeginPlay();
			FString InfoA, InfoB;
			const FVector B(A.X, A.Y, TopZ);
			UFGFactoryConnectionComponent* Source = Snap > 0 ? FindConnectorNear(World, A, Snap * 100, true, InfoA) : nullptr;
			UFGFactoryConnectionComponent* Target = Snap > 0 ? FindConnectorNear(World, B, Snap * 100, false, InfoB) : nullptr;
			if (Source && Source->IsConnected()) Source = nullptr;
			if (Target && Target->IsConnected()) Target = nullptr;

			// The first click sets the foot, the second the other end.
			H->UpdateHologramPlacement(Source ? MakePointHit(Source->GetComponentLocation(), Source->GetOuterBuildable(), Source->GetForwardVector()) : MakePointHit(A, nullptr, FVector::UpVector));
			if (!Source) H->SetActorLocationAndRotation(A, FRotator(0, YawA, 0));
			H->DoMultiStepPlacement(true);
			H->UpdateHologramPlacement(Target ? MakePointHit(Target->GetComponentLocation(), Target->GetOuterBuildable(), Target->GetForwardVector()) : MakePointHit(B, nullptr, FVector::UpVector));
			if (!Source) H->SetActorLocationAndRotation(A, FRotator(0, YawA, 0));
			FTransform* End = Top->ContainerPtrToValuePtr<FTransform>(H);
			const double Aimed = (H->GetActorLocation().Z + End->GetTranslation().Z) / 100;
			if (!Target)
			{
				*End = FTransform(FRotator(0, YawB - H->GetActorRotation().Yaw, 0), FVector(0, 0, TopZ - H->GetActorLocation().Z));
			}
			if (UFunction* Update = H->FindFunction(TEXT("OnRep_TopTransform"))) H->ProcessEvent(Update, nullptr);
			FLiftOpener::Directions(H);
			const FVector Foot = H->GetActorLocation();
			Result = FinishHoloBuild(H, World, TEXT("lift"), bDry);

			FString Ends;
			for (TActorIterator<AFGBuildableConveyorLift> It(World); It; ++It)
			{
				if (!IsValid(*It) || FVector::Dist(It->GetActorLocation(), Foot) > 20) continue;
				Ends = FString::Printf(TEXT("\"height\":%.2f,\"up\":%s"), It->GetHeight() / 100, It->IsFlowUpwards() ? TEXT("true") : TEXT("false"));
				for (UFGFactoryConnectionComponent* C : {It->GetConnection0(), It->GetConnection1()})
				{
					if (!C) continue;
					const FVector P = C->GetComponentLocation() / 100;
					Ends += FString::Printf(TEXT(",\"%s%d\":{\"x\":%.2f,\"y\":%.2f,\"z\":%.2f,\"yaw\":%.0f,\"connected\":%s}"), C->GetDirection() == EFactoryConnectionDirection::FCD_OUTPUT ? TEXT("out") : TEXT("in"),
						C == It->GetConnection0() ? 0 : 1, P.X, P.Y, P.Z, C->GetComponentRotation().Yaw, C->IsConnected() ? TEXT("true") : TEXT("false"));
				}
			}
			Result = Result.LeftChop(1) + FString::Printf(TEXT(",\"aimed_z\":%.2f,\"source\":%s,\"target\":%s%s%s}"), Aimed, Source ? *InfoA : TEXT("null"), Target ? *InfoB : TEXT("null"), Ends.IsEmpty() ? TEXT("") : TEXT(","), *Ends);
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	// Build a beam or column from one place to another: query, from {x,y,z}, to {x,y,z}.
	FMcpToolResult ToolBuildBeam(const TSharedPtr<FJsonObject>& Args)
	{
		FString Query;
		FVector Ends[2] = {FVector::ZeroVector, FVector::ZeroVector};
		bool bOk = Args->TryGetStringField(TEXT("query"), Query) && !Query.IsEmpty(), bDry = false;
		for (int32 i = 0; i < 2; ++i)
		{
			const TSharedPtr<FJsonObject>* O = nullptr;
			bOk = bOk && Args->TryGetObjectField(i ? TEXT("to") : TEXT("from"), O) && (*O)->TryGetNumberField(TEXT("x"), Ends[i].X) &&
				(*O)->TryGetNumberField(TEXT("y"), Ends[i].Y) && (*O)->TryGetNumberField(TEXT("z"), Ends[i].Z);
			Ends[i] *= 100;
		}
		Args->TryGetBoolField(TEXT("dry_run"), bDry);
		double Turn = 0;
		Args->TryGetNumberField(TEXT("turn"), Turn);
		const FVector Way = Ends[1] - Ends[0];
		if (!bOk || Way.Size() < 50)
		{
			return {true, TEXT("{\"error\":\"arguments query, from {x,y,z} and to {x,y,z} (meters, at least 0.5 apart) required\"}")};
		}
		UWorld* World = GetGameWorld();
		if (!World) return {true, TEXT("{\"error\":\"no active game world\"}")};
		FString Result;
		RunOnGameThread([&World, &Query, &Ends, &Way, bDry, Turn, &Result]()
		{
			TSubclassOf<UFGRecipe> Recipe;
			FString Product;
			TArray<FString> Near;
			APlayerController* PC = World->GetFirstPlayerController();
			AFGCharacterPlayer* Char = PC ? Cast<AFGCharacterPlayer>(PC->GetPawn()) : nullptr;
			if (!Char || !ResolveBuildRecipe(Query, Recipe, Product, Near))
			{
				Result = TEXT("{\"error\":\"no such beam, or no player\"}");
				return;
			}
			AFGHologram* H = AFGHologram::SpawnHologramFromRecipe(Recipe, Char, Ends[0], Char);
			const TSubclassOf<AFGBuildable> Class = AFGBuildable::GetBuildableClassFromRecipe(Recipe);
			const AFGBuildableBeam* Beam = Class ? Cast<AFGBuildableBeam>(Class->GetDefaultObject()) : nullptr;
			FFloatProperty* Length = FindFProperty<FFloatProperty>(AFGBeamHologram::StaticClass(), TEXT("mCurrentLength"));
			if (!Cast<AFGBeamHologram>(H) || !Beam || !Length)
			{
				if (H) H->Destroy();
				Result = TEXT("{\"error\":\"this is not a beam\"}");
				return;
			}
			if (Way.Size() > Beam->GetMaxLength() + 1)
			{
				H->Destroy();
				Result = FString::Printf(TEXT("{\"error\":\"longer than %.0f m\",\"max\":%.2f}"), Beam->GetMaxLength() / 100, Beam->GetMaxLength() / 100);
				return;
			}
			if (!H->HasActorBegunPlay()) H->DispatchBeginPlay();
			H->UpdateHologramPlacement(MakePointHit(Ends[0], nullptr, FVector(0, 0, 1)));
			// A beam runs along its own X axis.
			H->SetActorLocationAndRotation(Ends[0], FQuat(Way.GetSafeNormal(), FMath::DegreesToRadians(Turn)) * FRotationMatrix::MakeFromX(Way.GetSafeNormal()).ToQuat());
			Length->SetPropertyValue_InContainer(H, Way.Size());
			Result = FinishHoloBuild(H, World, TEXT("beam"), bDry);
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	// The curve of a Road Maker road, in its hologram or in the built road. That mod is
	// optional, so its types are only looked up by name. Points are in meters, in the world.
	struct FRoadPoint { FVector At; FVector Tangent; };
	struct FRoadCurve
	{
		UObject* Owner = nullptr;
		FArrayProperty* List = nullptr;
		FStructProperty* At = nullptr;
		FStructProperty* Tangent = nullptr;
		FTransform Base;
		TArray<FRoadPoint> Points;
	};
	TArray<FRoadCurve> RoadCurves(AActor* Of)
	{
		TArray<FRoadCurve> Found;
		if (!Of) return Found;
		for (TFieldIterator<FArrayProperty> It(Of->GetClass()); It; ++It)
		{
			const FStructProperty* Inner = CastField<FStructProperty>(It->Inner);
			if (!Inner || Inner->Struct->GetName() != TEXT("RMSplinePoint")) continue;
			FRoadCurve Curve;
			Curve.Owner = Of;
			Curve.List = *It;
			Curve.Base = Of->GetActorTransform();
			for (TFieldIterator<FStructProperty> Part(Inner->Struct); Part; ++Part)
			{
				if (Part->Struct != TBaseStructure<FVector>::Get()) continue;
				(Part->GetName() == TEXT("Tangent") ? Curve.Tangent : Curve.At) = *Part;
			}
			if (!Curve.At || !Curve.Tangent) continue;
			FScriptArrayHelper Items(Curve.List, Curve.List->ContainerPtrToValuePtr<void>(Of));
			for (int32 i = 0; i < Items.Num(); ++i)
			{
				Curve.Points.Add({*Curve.At->ContainerPtrToValuePtr<FVector>(Items.GetRawPtr(i)),
					*Curve.Tangent->ContainerPtrToValuePtr<FVector>(Items.GetRawPtr(i))});
			}
			Found.Add(Curve);
		}
		return Found;
	}
	FString RoadText(const TArray<FRoadCurve>& Curves)
	{
		FString Out;
		for (const FRoadCurve& C : Curves)
		{
			FString Points;
			for (const FRoadPoint& P : C.Points)
			{
				Points += FString::Printf(TEXT("%s[%.2f,%.2f,%.2f,%.2f,%.2f,%.2f]"), Points.IsEmpty() ? TEXT("") : TEXT(","),
					P.At.X / 100, P.At.Y / 100, P.At.Z / 100, P.Tangent.X / 100, P.Tangent.Y / 100, P.Tangent.Z / 100);
			}
			const FVector O = C.Base.GetLocation() / 100;
			Out += FString::Printf(TEXT("%s{\"name\":\"%s\",\"origin\":[%.2f,%.2f,%.2f,%.1f],\"points\":[%s]}"),
				Out.IsEmpty() ? TEXT("") : TEXT(","), *C.List->GetName(), O.X, O.Y, O.Z, C.Base.Rotator().Yaw, *Points);
		}
		return Out;
	}

	// The roads of Road Maker near a place, as points along their middle with their direction.
	FMcpToolResult ToolListRoads(const TSharedPtr<FJsonObject>& Args)
	{
		double X = 0, Y = 0, Radius = 100;
		if (!Args->TryGetNumberField(TEXT("x"), X) || !Args->TryGetNumberField(TEXT("y"), Y))
		{
			return {true, TEXT("{\"error\":\"arguments x,y (meters) required\"}")};
		}
		Args->TryGetNumberField(TEXT("radius_m"), Radius);
		UWorld* World = GetGameWorld();
		if (!World) return {true, TEXT("{\"error\":\"no active game world\"}")};
		FString Result;
		RunOnGameThread([&World, X, Y, Radius, &Result]()
		{
			FString Items;
			for (TActorIterator<AFGBuildable> It(World); It; ++It)
			{
				if (!IsValid(*It) || !It->GetClass()->GetName().StartsWith(TEXT("Build_Road_"))) continue;
				const TArray<FRoadCurve> Curves = RoadCurves(*It);
				if (Curves.IsEmpty()) continue;
				const FRoadCurve& C = Curves[0];
				FString Points;
				bool bNear = false;
				for (const FRoadPoint& P : C.Points)
				{
					const FVector At = C.Base.TransformPosition(P.At) / 100, T = C.Base.TransformVector(P.Tangent) / 100;
					bNear |= FVector::Dist2D(At, FVector(X, Y, 0)) <= Radius;
					Points += FString::Printf(TEXT("%s[%.2f,%.2f,%.2f,%.3f,%.3f,%.3f]"), Points.IsEmpty() ? TEXT("") : TEXT(","),
						At.X, At.Y, At.Z, T.X, T.Y, T.Z);
				}
				if (!bNear) continue;
				Items += FString::Printf(TEXT("%s{\"cls\":\"%s\",\"points\":[%s]}"), Items.IsEmpty() ? TEXT("") : TEXT(","), *It->GetClass()->GetName(), *Points);
			}
			Result = FString::Printf(TEXT("{\"items\":[%s]}"), *Items);
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	// Build one piece of a curved road with the Road Maker mod, if the player has it.
	// points: [{x,y,z,tx,ty,tz}], where t is the direction of the curve there.
	FMcpToolResult ToolBuildRoad(const TSharedPtr<FJsonObject>& Args)
	{
		double Width = 1;
		Args->TryGetNumberField(TEXT("width"), Width);
		bool bDry = false, bOwnCurve = true;
		Args->TryGetBoolField(TEXT("dry_run"), bDry);
		// false: let Road Maker choose the curve between the two ends.
		Args->TryGetBoolField(TEXT("exact"), bOwnCurve);
		TArray<FRoadPoint> Wanted;
		const TArray<TSharedPtr<FJsonValue>>* List = nullptr;
		if (Args->TryGetArrayField(TEXT("points"), List))
		{
			for (const TSharedPtr<FJsonValue>& V : *List)
			{
				const TSharedPtr<FJsonObject>* O = nullptr;
				double N[6] = {0, 0, 0, 0, 0, 0};
				const TCHAR* Names[6] = {TEXT("x"), TEXT("y"), TEXT("z"), TEXT("tx"), TEXT("ty"), TEXT("tz")};
				if (!V->TryGetObject(O)) continue;
				for (int32 i = 0; i < 6; ++i) (*O)->TryGetNumberField(Names[i], N[i]);
				Wanted.Add({FVector(N[0], N[1], N[2]) * 100, FVector(N[3], N[4], N[5]) * 100});
			}
		}
		if (Wanted.Num() < 2 || Wanted.Num() > 200 || Width < 1 || Width > 4)
		{
			return {true, TEXT("{\"error\":\"arguments width (1 to 4) and points (2 to 200) required\"}")};
		}
		UWorld* World = GetGameWorld();
		if (!World) return {true, TEXT("{\"error\":\"no active game world\"}")};
		FString Result;
		RunOnGameThread([&World, Width, bDry, bOwnCurve, &Wanted, &Result]()
		{
			const FString Name = FString::Printf(TEXT("Recipe_Road_%dx_C"), FMath::RoundToInt(Width));
			TSubclassOf<UFGRecipe> Recipe;
			if (const AFGRecipeManager* Recipes = AFGRecipeManager::Get(World))
			{
				for (const TSubclassOf<UFGRecipe>& R : Recipes->GetAllAvailableRecipes())
				{
					if (R && R->GetName() == Name && R->GetPathName().StartsWith(TEXT("/RoadMaker/"))) Recipe = R;
				}
			}
			if (!Recipe)
			{
				Result = TEXT("{\"error\":\"Curved roads need the Road Maker mod, with its roads unlocked.\"}");
				return;
			}
			APlayerController* PC = World->GetFirstPlayerController();
			AFGCharacterPlayer* Char = PC ? Cast<AFGCharacterPlayer>(PC->GetPawn()) : nullptr;
			if (!Char)
			{
				Result = TEXT("{\"error\":\"no player\"}");
				return;
			}
			const FVector From = Wanted[0].At;
			double Length = 0;
			for (int32 i = 1; i < Wanted.Num(); ++i) Length += FVector::Dist(Wanted[i - 1].At, Wanted[i].At);
			AFGHologram* H = AFGHologram::SpawnHologramFromRecipe(Recipe, Char, From, Char);
			if (!H)
			{
				Result = TEXT("{\"error\":\"road hologram spawn failed\"}");
				return;
			}
			if (!H->HasActorBegunPlay()) H->DispatchBeginPlay();
			const FVector Up(0, 0, 1);
			H->UpdateHologramPlacement(MakePointHit(From, nullptr, Up));
			// It puts the road on top of the aimed point. The points say where its surface goes.
			const FVector Aim = From - FVector(0, 0, H->GetActorLocation().Z - From.Z);
			H->UpdateHologramPlacement(MakePointHit(Aim, nullptr, Up));
			H->DoMultiStepPlacement(true);
			// Road Maker checks the curve it chooses itself, so give it a straight road of the
			// same length. The app checks the turns of the real curve.
			const FVector Ahead = H->GetActorForwardVector() * Length;
			H->UpdateHologramPlacement(MakePointHit(bOwnCurve ? Aim + Ahead : Wanted.Last().At, nullptr, Up));
			H->ValidatePlacementAndCost(PlayerInventory(World));
			FString Limits;
			for (AActor* Of : {(AActor*)H, (AActor*)AFGBuildable::GetBuildableClassFromRecipe(Recipe)->GetDefaultObject<AFGBuildable>()})
			{
				for (TFieldIterator<FFloatProperty> It(Of->GetClass()); It; ++It)
				{
					const FString N = It->GetName();
					if (N != TEXT("mMinInnerEdgeRadius") && N != TEXT("mMinLength") && N != TEXT("mMaxLength") && N != TEXT("mMaxSlope")) continue;
					Limits += FString::Printf(TEXT("%s\"%s\":%.2f"), Limits.IsEmpty() ? TEXT("") : TEXT(","), *N, It->GetPropertyValue_InContainer(Of));
				}
			}
			const FString Before = RoadText(RoadCurves(H));
			if (bOwnCurve)
			{
				int32 Set = 0;
				for (FRoadCurve& C : RoadCurves(H))
				{
					if (C.Points.Num() < 2) continue;
					// Its points are either in the world or relative to the road's start.
					const bool bLocal = C.Points[0].At.Size() < 1000 && From.Size() > 2000;
					FScriptArrayHelper Items(C.List, C.List->ContainerPtrToValuePtr<void>(H));
					Items.Resize(Wanted.Num());
					for (int32 i = 0; i < Wanted.Num(); ++i)
					{
						*C.At->ContainerPtrToValuePtr<FVector>(Items.GetRawPtr(i)) =
							bLocal ? C.Base.InverseTransformPosition(Wanted[i].At) : Wanted[i].At;
						*C.Tangent->ContainerPtrToValuePtr<FVector>(Items.GetRawPtr(i)) =
							bLocal ? C.Base.InverseTransformVector(Wanted[i].Tangent) : Wanted[i].Tangent;
					}
					++Set;
				}
				if (!Set)
				{
					H->Destroy();
					Result = FString::Printf(TEXT("{\"error\":\"This version of Road Maker works differently.\",\"curves\":[%s]}"), *Before);
					return;
				}
			}
			TSet<AActor*> Old;
			for (TActorIterator<AFGBuildable> It(World); It; ++It) if (It->GetBuiltWithRecipe() == Recipe) Old.Add(*It);
			Result = FinishHoloBuild(H, World, TEXT("road"), bDry);
			FString After;
			for (TActorIterator<AFGBuildable> It(World); It; ++It)
			{
				if (IsValid(*It) && It->GetBuiltWithRecipe() == Recipe && !Old.Contains(*It)) After = RoadText(RoadCurves(*It));
			}
			Result = Result.Left(Result.Len() - 1) + FString::Printf(TEXT(",\"limits\":{%s},\"first\":[%s],\"road\":[%s]}"), *Limits, *Before, *After);
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	UFGPowerConnectionComponent* FindPowerConnectorNear(UWorld* World, const FVector& P, double RadiusUU, FString& OutInfo)
	{
		UFGPowerConnectionComponent* Best = nullptr;
		float BestDist = 1e30f;
		for (TActorIterator<AFGBuildable> It(World); It; ++It)
		{
			if (!*It || !IsValid(*It) || (*It)->IsValidLowLevelFast(true) == false) continue;
			AFGBuildable* B = *It;
			if (!B || !IsValid(B) || B->IsValidLowLevelFast(true) == false) continue;
			if (!IsValid(B)) continue;
			TArray<UFGPowerConnectionComponent*> Comps;
			B->GetComponents<UFGPowerConnectionComponent>(Comps);
			for (UFGPowerConnectionComponent* C : Comps)
			{
				if (!C) continue;
				const float D = FVector::Dist(C->GetComponentLocation(), P);
				if (D > RadiusUU || D >= BestDist) continue;
				Best = C;
				BestDist = D;
			}
		}
		if (Best)
		{
			AActor* Owner = Best->GetOwner();
			OutInfo = FString::Printf(TEXT("{\"class\":\"%s\",\"distance_m\":%.1f}"),
				Owner ? *Owner->GetClass()->GetName() : TEXT("?"), BestDist / 100.0);
		}
		return Best;
	}

	FMcpToolResult ToolWire(const TSharedPtr<FJsonObject>& Args)
	{
		double AX = 0, AY = 0, AZ = 0, BX = 0, BY = 0, BZ = 0, RA = 12.0, RB = 12.0;
		if (!Args->TryGetNumberField(TEXT("x1"), AX) || !Args->TryGetNumberField(TEXT("y1"), AY) || !Args->TryGetNumberField(TEXT("z1"), AZ) ||
			!Args->TryGetNumberField(TEXT("x2"), BX) || !Args->TryGetNumberField(TEXT("y2"), BY) || !Args->TryGetNumberField(TEXT("z2"), BZ))
			return {true, TEXT("{\"error\":\"x1,y1,z1,x2,y2,z2 (meters) required\"}")};
		Args->TryGetNumberField(TEXT("r1"), RA);
		Args->TryGetNumberField(TEXT("r2"), RB);

		UWorld* World = GetGameWorld();
		if (!World) return {true, TEXT("{\"error\":\"no active game world\"}")};
		FString Result;
		RunOnGameThread([&World, AX, AY, AZ, BX, BY, BZ, RA, RB, &Result]()
		{
			const FVector A(AX * 100.0, AY * 100.0, AZ * 100.0);
			const FVector B(BX * 100.0, BY * 100.0, BZ * 100.0);

			auto CircuitOf = [](UFGPowerConnectionComponent* C) -> UObject*
			{
				UObject* Circ = nullptr;
				if (UFunction* F = C->FindFunction(FName(TEXT("GetPowerCircuit")))) C->ProcessEvent(F, &Circ);
				return Circ;
			};

			FString AInfo, BInfo;
			UFGPowerConnectionComponent* CompA = FindPowerConnectorNear(World, A, RA * 100.0, AInfo);
			UFGPowerConnectionComponent* CompB = FindPowerConnectorNear(World, B, RB * 100.0, BInfo);
			if (!CompA || !CompB)
			{
				Result = FString::Printf(TEXT("{\"error\":\"power connector not found\",\"a\":%s,\"b\":%s}"),
					CompA ? *AInfo : TEXT("null"), CompB ? *BInfo : TEXT("null"));
				return;
			}
			UObject* CircA = CircuitOf(CompA);
			UObject* CircB = CircuitOf(CompB);
			if (CircA && CircA == CircB)
			{
				Result = FString::Printf(TEXT("{\"alreadyConnected\":true,\"a\":%s,\"b\":%s}"), *AInfo, *BInfo);
				return;
			}

			// Wires have no build-menu recipe: vanilla constructs Build_PowerLine and calls
			// its native Connect() between the two circuit connection components. Do exactly
			// that (the wire hologram path needs real physics snaps we cannot fake reliably).
			TArray<FString> NearW;
			UClass* WireCls = FindClassByPattern(AFGBuildableWire::StaticClass(), TEXT("PowerLine"), NearW);
			if (!WireCls)
			{
				// No wire instance ever built in this save -> class not loaded. Force-load
				// the vanilla blueprint (path from save-format docs).
				WireCls = StaticLoadClass(AFGBuildableWire::StaticClass(), nullptr,
					TEXT("/Game/FactoryGame/Buildable/Factory/PowerLine/Build_PowerLine.Build_PowerLine_C"));
			}
			if (!WireCls)
			{
				Result = TEXT("{\"error\":\"wire class not found\"}");
				return;
			}

			const FVector P0 = CompA->GetComponentLocation();
			const FVector P1 = CompB->GetComponentLocation();
			FTransform WT;
			WT.SetTranslation((P0 + P1) * 0.5);
			WT.SetRotation((P1 - P0).GetSafeNormal().ToOrientationQuat());
			AFGBuildableWire* Wire = World->SpawnActorDeferred<AFGBuildableWire>(WireCls, WT, nullptr, nullptr, ESpawnActorCollisionHandlingMethod::AlwaysSpawn);
			if (!Wire)
			{
				Result = TEXT("{\"error\":\"wire spawn failed\"}");
				return;
			}
			UGameplayStatics::FinishSpawningActor(Wire, WT);
			const bool bConn = Wire->Connect(CompA, CompB);

			UObject* CircA2 = CircuitOf(CompA);
			UObject* CircB2 = CircuitOf(CompB);
			const bool bSame = CircA2 && (CircA2 == CircB2);
			const FVector WL = Wire->GetActorLocation();
			if (!bConn || !bSame)
			{
				// Clean up a dangling wire so we do not litter the world on failure.
				Wire->Destroy();
				Result = FString::Printf(TEXT("{\"error\":\"wire connect failed\",\"connect\":%s,\"sameCircuit\":%s,\"a\":%s,\"b\":%s}"),
					bConn ? TEXT("true") : TEXT("false"), bSame ? TEXT("true") : TEXT("false"), *AInfo, *BInfo);
				return;
			}
			Result = FString::Printf(TEXT("{\"built\":\"Build_PowerLine\",\"at\":{\"x\":%.1f,\"y\":%.1f,\"z\":%.1f},\"sameCircuit\":true,\"a\":%s,\"b\":%s}"),
				WL.X / 100.0, WL.Y / 100.0, WL.Z / 100.0, *AInfo, *BInfo);
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	FMcpToolResult ToolWireChain(const TSharedPtr<FJsonObject>& Args)
	{
		double AX = 0, AY = 0, AZ = 0, BX = 0, BY = 0, BZ = 0, RA = 4.0, RB = 4.0, Spacing = 25.0;
		if (!Args->TryGetNumberField(TEXT("x1"), AX) || !Args->TryGetNumberField(TEXT("y1"), AY) || !Args->TryGetNumberField(TEXT("z1"), AZ) ||
			!Args->TryGetNumberField(TEXT("x2"), BX) || !Args->TryGetNumberField(TEXT("y2"), BY) || !Args->TryGetNumberField(TEXT("z2"), BZ))
			return FMcpToolResult{true, TEXT("{\"error\":\"x1,y1,z1,x2,y2,z2 (meters) required\"}")};
		Args->TryGetNumberField(TEXT("r1"), RA);
		Args->TryGetNumberField(TEXT("r2"), RB);
		Args->TryGetNumberField(TEXT("spacing_m"), Spacing);
		UWorld* World = GetGameWorld();
		if (!World) return FMcpToolResult{true, TEXT("{\"error\":\"no active game world\"}")};
		FString Result;
		RunOnGameThread([&World, AX, AY, AZ, BX, BY, BZ, RA, RB, Spacing, &Result]()
		{
			const FVector A(AX * 100.0, AY * 100.0, AZ * 100.0);
			const FVector B(BX * 100.0, BY * 100.0, BZ * 100.0);
			FString AInfo, BInfo;
			UFGPowerConnectionComponent* CompA = FindPowerConnectorNear(World, A, RA * 100.0, AInfo);
			UFGPowerConnectionComponent* CompB = FindPowerConnectorNear(World, B, RB * 100.0, BInfo);
			if (!CompA || !CompB)
			{
				Result = FString::Printf(TEXT("{\"error\":\"power connector not found\",\"a\":%s,\"b\":%s}"),
					CompA ? *AInfo : TEXT("null"), CompB ? *BInfo : TEXT("null"));
				return;
			}
			TArray<FString> NearNames;
			UClass* PoleCls = FindClassByPattern(AFGBuildablePowerPole::StaticClass(), TEXT("Pole"), NearNames);
			if (!PoleCls)
			{
				static const TCHAR* Paths[] = {
					TEXT("/Game/FactoryGame/Buildable/Factory/PowerPole/PowerPole_01.PowerPole_01_C"),
					TEXT("/Game/FactoryGame/Buildable/Factory/PowerPole/Build_PowerPole.Build_PowerPole_C"),
					TEXT("/Game/FactoryGame/Buildable/Factory/PowerPole/PowerPole1.PowerPole1_C"),
					TEXT("/Game/FactoryGame/Buildable/Factory/PowerPole/SmallPowerPole.SmallPowerPole_C"),
				};
				for (const TCHAR* P : Paths)
				{
					PoleCls = StaticLoadClass(AFGBuildablePowerPole::StaticClass(), nullptr, P);
					if (PoleCls) break;
				}
			}
			if (!PoleCls)
			{
				FString Ns; for (const FString& N : NearNames) Ns += N + TEXT("|");
				Result = FString::Printf(TEXT("{\"error\":\"power pole class not found\",\"near\":\"%s\"}"), *Ns);
				return;
			}
			auto CircuitOf = [](UFGPowerConnectionComponent* C) -> UObject*
			{
				UObject* Circ = nullptr;
				if (UFunction* F = C->FindFunction(FName(TEXT("GetPowerCircuit")))) C->ProcessEvent(F, &Circ);
				return Circ;
			};
			UClass* WireCls = FindClassByPattern(AFGBuildableWire::StaticClass(), TEXT("PowerLine"), NearNames);
			if (!WireCls)
				WireCls = StaticLoadClass(AFGBuildableWire::StaticClass(), nullptr,
					TEXT("/Game/FactoryGame/Buildable/Factory/PowerLine/Build_PowerLine.Build_PowerLine_C"));
			if (!WireCls) { Result = TEXT("{\"error\":\"wire class not found\"}"); return; }
			auto ConnectPair = [&](UFGPowerConnectionComponent* Ca, UFGPowerConnectionComponent* Cb) -> bool
			{
				const FVector P0 = Ca->GetComponentLocation();
				const FVector P1 = Cb->GetComponentLocation();
				FTransform WT;
				WT.SetTranslation((P0 + P1) * 0.5);
				WT.SetRotation((P1 - P0).GetSafeNormal().ToOrientationQuat());
				AFGBuildableWire* Wire = World->SpawnActorDeferred<AFGBuildableWire>(WireCls, WT, nullptr, nullptr, ESpawnActorCollisionHandlingMethod::AlwaysSpawn);
				if (!Wire) return false;
				UGameplayStatics::FinishSpawningActor(Wire, WT);
				if (!Wire->Connect(Ca, Cb)) { Wire->Destroy(); return false; }
				return true;
			};
			const FVector P0 = CompA->GetComponentLocation();
			const FVector P1 = CompB->GetComponentLocation();
			const double Len = FVector::Dist(P0, P1);
			const double StepU = FMath::Max(600.0, Spacing * 100.0);
			const int32 N = FMath::Max(0, FMath::CeilToInt(Len / StepU) - 1);
			UFGPowerConnectionComponent* Prev = CompA;
			int32 Poles = 0, Wires = 0;
			for (int32 i = 1; i <= N; ++i)
			{
				const double T = (double)i / (double)(N + 1);
				const FVector MP = P0 + (P1 - P0) * T;
				FString TmpInfo;
				UFGPowerConnectionComponent* Cur = FindPowerConnectorNear(World, MP, 400.0, TmpInfo);
				if (!Cur)
				{
					FHitResult Hit;
					FCollisionQueryParams Q(SCENE_QUERY_STAT(McpChainZ), false);
					const FVector S(MP.X, MP.Y, MP.Z + 5000.0), E(MP.X, MP.Y, MP.Z - 5000.0);
					double GZ = MP.Z;
					if (World->LineTraceSingleByChannel(Hit, S, E, ECC_WorldStatic, Q)) GZ = Hit.ImpactPoint.Z;
					FTransform PT(FRotator(0.0, (P1 - P0).Rotation().Yaw, 0.0), FVector(MP.X, MP.Y, GZ));
					AFGBuildablePowerPole* Pole = World->SpawnActorDeferred<AFGBuildablePowerPole>(
						PoleCls, PT, nullptr, nullptr, ESpawnActorCollisionHandlingMethod::AlwaysSpawn);
					if (!Pole) { Result = FString::Printf(TEXT("{\"error\":\"pole spawn failed at step %d\"}"), i); return; }
					UGameplayStatics::FinishSpawningActor(Pole, PT);
					Poles++;
					const FVector Top = Pole->GetActorLocation() + FVector(0, 0, 500.0);
					Cur = FindPowerConnectorNear(World, Top, 900.0, TmpInfo);
					if (!Cur)
					{
						Pole->Destroy();
						Result = FString::Printf(TEXT("{\"error\":\"pole has no connector at step %d\",\"poleClass\":\"%s\"}"), i, *PoleCls->GetName());
						return;
					}
				}
				if (!ConnectPair(Prev, Cur)) { Result = FString::Printf(TEXT("{\"error\":\"wire failed at step %d\"}"), i); return; }
				Wires++;
				Prev = Cur;
			}
			if (!ConnectPair(Prev, CompB)) { Result = TEXT("{\"error\":\"final wire failed\"}"); return; }
			Wires++;
			const bool bSame = CircuitOf(CompA) && CircuitOf(CompA) == CircuitOf(CompB);
			Result = FString::Printf(TEXT("{\"poles\":%d,\"wires\":%d,\"sameCircuit\":%s,\"poleClass\":\"%s\",\"a\":%s,\"b\":%s}"),
				Poles, Wires, bSame ? TEXT("true") : TEXT("false"), *PoleCls->GetName(), *AInfo, *BInfo);
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	FMcpToolResult ToolPowerCheck(const TSharedPtr<FJsonObject>& Args)
	{
		double NX = 0, NY = 0, Radius = 80.0;
		if (!Args->TryGetNumberField(TEXT("near_x"), NX) || !Args->TryGetNumberField(TEXT("near_y"), NY))
			return FMcpToolResult{false, TEXT("{\"error\":\"near_x,near_y required\"}")};
		Args->TryGetNumberField(TEXT("radius_m"), Radius);
		bool bStartArg = false;
		Args->TryGetBoolField(TEXT("start"), bStartArg);
		const double R2 = Radius * 100.0;
		UWorld* World = GetGameWorld();
		if (!World) return FMcpToolResult{false, TEXT("{\"error\":\"no active game world\"}")};
		FString Result;
		RunOnGameThread([&World, NX, NY, R2, bStartArg, &Result]()
		{
			FString Gens, Comps;
			int32 GenN = 0, CompN = 0;
			auto SocketStr = [](AActor* A) -> FString
			{
				FString S;
				if (!A) return S;
				TArray<UFGPowerConnectionComponent*> PCs;
				A->GetComponents<UFGPowerConnectionComponent>(PCs);
				for (UFGPowerConnectionComponent* PC : PCs)
				{
					if (!PC) continue;
					const FVector PL = PC->GetComponentLocation();
					if (!S.IsEmpty()) S += TEXT(",");
					S += FString::Printf(TEXT("{\"px\":%.2f,\"py\":%.2f,\"pz\":%.2f}"), PL.X / 100.0, PL.Y / 100.0, PL.Z / 100.0);
				}
				return S;
			};
			for (TActorIterator<AFGBuildableGenerator> It(World); It; ++It)
			{
				if (!*It || !IsValid(*It) || (*It)->IsValidLowLevelFast(true) == false) continue;
				AFGBuildableGenerator* G = *It;
				if (!G || !IsValid(G) || G->IsValidLowLevelFast(true) == false) continue;
				const FVector L = G->GetActorLocation();
				const double DX = L.X - NX * 100.0, DY = L.Y - NY * 100.0;
				if (DX * DX + DY * DY > R2 * R2) continue;
				bool bCan = false; float Cap = -1.f; bool bHasFuel = false; float FuelAmt = -1.f;
				if (UFunction* F = G->FindFunction(FName(TEXT("CanStartPowerProduction")))) G->ProcessEvent(F, &bCan);
				if (UFunction* F2 = G->FindFunction(FName(TEXT("GetPowerProductionCapacity")))) G->ProcessEvent(F2, &Cap);
				if (UFunction* F3 = G->FindFunction(FName(TEXT("HasFuel"))))
				{
					G->ProcessEvent(F3, &bHasFuel);
				}
				else
				{
					bHasFuel = bCan;
				}
				if (UFunction* F4 = G->FindFunction(FName(TEXT("GetFuelAmount")))) G->ProcessEvent(F4, &FuelAmt);
				if (bStartArg)
				{
					if (UFunction* F5 = G->FindFunction(FName(TEXT("Factory_StartPowerProduction")))) G->ProcessEvent(F5, nullptr);
				}
				FString CanStr = bCan ? FString(TEXT("true")) : FString(TEXT("false"));
				FString FuelStr = bHasFuel ? FString(TEXT("true")) : FString(TEXT("false"));
				if (!Gens.IsEmpty()) Gens += TEXT(",");
				Gens += FString::Printf(TEXT("{\"class\":\"%s\",\"x\":%.1f,\"y\":%.1f,\"canStart\":%s,\"capacity\":%.1f,\"hasFuel\":%s,\"fuelAmount\":%.1f,\"sockets\":[%s]}"),
					*G->GetClass()->GetName(), L.X / 100.0, L.Y / 100.0, *CanStr, Cap, *FuelStr, FuelAmt, *SocketStr(G));
				if (++GenN >= 6) break;
			}
			for (TObjectIterator<UFGPowerInfoComponent> It; It; ++It)
			{
				UFGPowerInfoComponent* C = *It;
				if (!C || !IsValid(C) || C->IsValidLowLevelFast(true) == false) continue;
				if (!C || !IsValid(C)) continue;
				AActor* Ow = C->GetOwner();
				if (!Ow || !IsValid(Ow) || Ow->GetWorld() != World) continue;
				const FVector L = Ow->GetActorLocation();
				const double DX = L.X - NX * 100.0, DY = L.Y - NY * 100.0;
				if (DX * DX + DY * DY > R2 * R2) continue;
				float Actual = -1.f, Target = -1.f;
				if (UFunction* F = C->FindFunction(FName(TEXT("GetActualConsumption")))) C->ProcessEvent(F, &Actual);
				if (UFunction* F2 = C->FindFunction(FName(TEXT("GetTargetConsumption")))) C->ProcessEvent(F2, &Target);
				UObject* Circ = nullptr;
				if (UFunction* F3 = C->FindFunction(FName(TEXT("GetPowerCircuit")))) C->ProcessEvent(F3, &Circ);
				if (!Comps.IsEmpty()) Comps += TEXT(",");
				Comps += FString::Printf(TEXT("{\"owner\":\"%s\",\"x\":%.1f,\"y\":%.1f,\"actual\":%.2f,\"target\":%.2f,\"net\":%s,\"sockets\":[%s]}"),
					*Ow->GetClass()->GetName(), L.X / 100.0, L.Y / 100.0, Actual, Target, Circ ? TEXT("true") : TEXT("false"), *SocketStr(Ow));
				if (++CompN >= 30) break;
			}
			Result = FString::Printf(TEXT("{\"generators\":[%s],\"powerConsumers\":[%s]}"), *Gens, *Comps);
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	FMcpToolResult ToolMachineStatus(const TSharedPtr<FJsonObject>& Args)
	{
		double NX = 0, NY = 0, NZ = 0;
		if (!Args->TryGetNumberField(TEXT("near_x"), NX) || !Args->TryGetNumberField(TEXT("near_y"), NY) || !Args->TryGetNumberField(TEXT("near_z"), NZ))
		{
			return {true, TEXT("{\"error\":\"near_x,near_y,near_z (meters) required\"}")};
		}
		double Radius = 50.0;
		Args->TryGetNumberField(TEXT("radius_m"), Radius);
		FString ClassFilter;
		Args->TryGetStringField(TEXT("class"), ClassFilter);
		int32 Limit = 15;
		Args->TryGetNumberField(TEXT("limit"), Limit);
		Limit = FMath::Clamp(Limit, 1, 100);

		UWorld* World = GetGameWorld();
		if (!World)
		{
			return {true, TEXT("{\"error\":\"no active game world\"}")};
		}
		FString Result;
		RunOnGameThread([&World, NX, NY, NZ, Radius, &ClassFilter, Limit, &Result]()
		{
			const FVector Center(NX * 100.0, NY * 100.0, NZ * 100.0);
			const FString F = LowerUnicode(ClassFilter);
			TArray<TSharedPtr<FJsonValue>> Machines;
			int32 Total = 0;
			for (TActorIterator<AFGBuildableFactory> It(World); It; ++It)
			{
				if (!*It || !IsValid(*It) || (*It)->IsValidLowLevelFast(true) == false) continue;
				AFGBuildableFactory* M = *It;
				if (!M || !IsValid(M) || M->IsValidLowLevelFast(true) == false) continue;
				const FVector Loc = M->GetActorLocation();
				if (FVector::Dist(Loc, Center) > Radius * 100.0) continue;
				const FString Cls = M->GetClass()->GetName();
				if (!F.IsEmpty() && !LowerUnicode(Cls).Contains(F)) continue;
				++Total;
				if (Machines.Num() >= Limit) continue;

				TSharedRef<FJsonObject> J = MakeShared<FJsonObject>();
				J->SetStringField(TEXT("class"), Cls);
				J->SetNumberField(TEXT("x"), Loc.X / 100.0);
				J->SetNumberField(TEXT("y"), Loc.Y / 100.0);
				J->SetNumberField(TEXT("z"), Loc.Z / 100.0);

				if (AFGBuildableManufacturer* Manu = Cast<AFGBuildableManufacturer>(M))
				{
					TSubclassOf<UFGRecipe> Recipe = Manu->GetCurrentRecipe();
					const UFGRecipe* RCDO = Recipe ? Recipe.GetDefaultObject() : nullptr;
					if (RCDO)
					{
						TArray<TSharedPtr<FJsonValue>> Prods;
						for (const FItemAmount& P : RCDO->GetProducts())
						{
							TSharedRef<FJsonObject> PJ = MakeShared<FJsonObject>();
							PJ->SetStringField(TEXT("item"), ItemName(P.ItemClass));
							PJ->SetNumberField(TEXT("perCycle"), P.Amount);
							Prods.Add(MakeShared<FJsonValueObject>(PJ));
						}
						J->SetArrayField(TEXT("recipeProducts"), Prods);
					}
					else
					{
						J->SetStringField(TEXT("recipeProducts"), TEXT("none"));
					}
				}

				TArray<TSharedPtr<FJsonValue>> Conns;
				TArray<UFGFactoryConnectionComponent*> CompArray;
				M->GetComponents<UFGFactoryConnectionComponent>(CompArray);
				for (UFGFactoryConnectionComponent* C : CompArray)
				{
					if (!C) continue;
					TSharedRef<FJsonObject> CJ = MakeShared<FJsonObject>();
					CJ->SetStringField(TEXT("dir"), C->GetDirection() == EFactoryConnectionDirection::FCD_INPUT ? TEXT("in") : TEXT("out"));
			CJ->SetNumberField(TEXT("cx"), C->GetComponentLocation().X / 100.0);
			CJ->SetNumberField(TEXT("cy"), C->GetComponentLocation().Y / 100.0);
			CJ->SetNumberField(TEXT("cz"), C->GetComponentLocation().Z / 100.0);
					CJ->SetBoolField(TEXT("connected"), C->IsConnected());
					if (C->GetDirection() == EFactoryConnectionDirection::FCD_OUTPUT)
					{
						TArray<FInventoryItem> Peeked;
						if (C->Factory_PeekOutput(Peeked) && Peeked.Num() > 0)
						{
							CJ->SetStringField(TEXT("carries"), ItemName(Peeked[0].GetItemClass()));
						}
					}
					Conns.Add(MakeShared<FJsonValueObject>(CJ));
				}
				J->SetArrayField(TEXT("connections"), Conns);

				TArray<TSharedPtr<FJsonValue>> Pipes;
				TArray<UFGPipeConnectionComponent*> PipeComps;
				M->GetComponents<UFGPipeConnectionComponent>(PipeComps);
				for (UFGPipeConnectionComponent* C : PipeComps)
				{
					if (C) Pipes.Add(MakeShared<FJsonValueObject>(PipePort(C)));
				}
				if (Pipes.Num()) J->SetArrayField(TEXT("pipes"), Pipes);

				TArray<TSharedPtr<FJsonValue>> Power;
				TArray<UFGPowerConnectionComponent*> PComps;
				M->GetComponents<UFGPowerConnectionComponent>(PComps);
				for (UFGPowerConnectionComponent* PC : PComps)
				{
					if (!PC) continue;
					TSharedRef<FJsonObject> PJ = MakeShared<FJsonObject>();
					const FVector PL = PC->GetComponentLocation();
					PJ->SetNumberField(TEXT("px"), PL.X / 100.0);
					PJ->SetNumberField(TEXT("py"), PL.Y / 100.0);
					PJ->SetNumberField(TEXT("pz"), PL.Z / 100.0);
					Power.Add(MakeShared<FJsonValueObject>(PJ));
				}
				J->SetArrayField(TEXT("powerSockets"), Power);
				Machines.Add(MakeShared<FJsonValueObject>(J));
			}
			TSharedRef<FJsonObject> Root = MakeShared<FJsonObject>();
			Root->SetNumberField(TEXT("totalMachines"), Total);
			Root->SetArrayField(TEXT("machines"), Machines);
			Result = FinishJson(Root);
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	FMcpToolResult ToolConstructTest(const TSharedPtr<FJsonObject>& Args)
	{
		FString Query;
		if (!Args->TryGetStringField(TEXT("query"), Query) || Query.IsEmpty())
			return {true, TEXT("{\"error\":\"query required\"}")};
		double X = 0, Y = 0, Z = 0;
		if (!Args->TryGetNumberField(TEXT("x"), X) || !Args->TryGetNumberField(TEXT("y"), Y) || !Args->TryGetNumberField(TEXT("z"), Z))
			return {true, TEXT("{\"error\":\"x,y,z required\"}")};

		UWorld* World = GetGameWorld();
		if (!World) return {true, TEXT("{\"error\":\"no active game world\"}")};
		FString Result;
		RunOnGameThread([&World, &Query, X, Y, Z, &Result]()
		{
			TSubclassOf<UFGRecipe> Recipe = nullptr;
			FString ProductName;
			TArray<FString> Near;
			if (!ResolveBuildRecipe(Query, Recipe, ProductName, Near))
			{
				Result = TEXT("{\"error\":\"no recipe\"}");
				return;
			}
			APlayerController* PC = World->GetFirstPlayerController();
			AFGCharacterPlayer* Char = PC ? Cast<AFGCharacterPlayer>(PC->GetPawn()) : nullptr;
			const FVector Target(X * 100.0, Y * 100.0, Z * 100.0);
			AFGHologram* H = AFGHologram::SpawnHologramFromRecipe(Recipe, Char ? (AActor*)Char : (AActor*)World->GetWorldSettings(), Target, Char);
			if (!H) { Result = TEXT("{\"error\":\"holo spawn failed\"}"); return; }

			FHitResult PlaceHit;
			FCollisionQueryParams Params(FName(TEXT("McpCtTrace")));
			bool bReal = World->LineTraceSingleByChannel(PlaceHit, Target + FVector(0, 0, 3000.0), Target - FVector(0, 0, 5000.0), ECC_Visibility, Params);
			H->UpdateHologramPlacement(bReal ? PlaceHit : MakePointHit(Target, nullptr, FVector::UpVector));

			const bool bCanBefore = H->CanConstruct();
			TArray<TSubclassOf<UFGConstructDisqualifier>> Dq;
			H->GetConstructDisqualifiers(Dq);
			FString DqList;
			for (auto& D : Dq) { if (!D) continue; const UFGConstructDisqualifier* C = D->GetDefaultObject<UFGConstructDisqualifier>(); DqList += D->GetName() + (C && CastField<FBoolProperty>(C->GetClass()->FindPropertyByName(FName(TEXT("mIsSoftDisqualifier")))) ? TEXT("") : TEXT("")); DqList += TEXT(";"); }

			H->ResetConstructDisqualifiers();
			H->SetPlacementMaterialState(EHologramMaterialState::HMS_OK);
			const bool bCanAfter = H->CanConstruct();

			AActor* Built = nullptr;
			FString Err;
			TArray<AActor*> Children;
			// Wrap: Construct may assert/crash if truly invalid; we accept the risk deliberately (throwaway test).
			if (AFGBuildableHologram* BH = Cast<AFGBuildableHologram>(H))
				Built = BH->Construct(Children, FNetConstructionID());
			else
				Built = H->Construct(Children, FNetConstructionID());
			H->Destroy();
			if (Built)
			{
				const FVector L = Built->GetActorLocation();
				Result = FString::Printf(TEXT("{\"constructed\":\"%s\",\"at\":{\"x\":%.1f,\"y\":%.1f,\"z\":%.1f},\"canBefore\":%s,\"canAfterReset\":%s,\"dqWas\":\"%s\"}"),
					*Built->GetClass()->GetName(), L.X / 100.0, L.Y / 100.0, L.Z / 100.0,
					bCanBefore ? TEXT("true") : TEXT("false"), bCanAfter ? TEXT("true") : TEXT("false"), *DqList);
			}
			else
			{
				Result = FString::Printf(TEXT("{\"constructed\":null,\"canBefore\":%s,\"canAfterReset\":%s,\"dqWas\":\"%s\"}"),
					bCanBefore ? TEXT("true") : TEXT("false"), bCanAfter ? TEXT("true") : TEXT("false"), *DqList);
			}
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	// Convert lightweight (instanced) buildables - foundations especially - into
	// real registered actors within a radius, using the game's own converter
	// subsystem (same mechanism that triggers when a player walks up to them).
	FMcpToolResult ToolLightweightConvert(const TSharedPtr<FJsonObject>& Args)
	{
		double X = 0, Y = 0, Z = 0, R = 15;
		if (!Args->TryGetNumberField(TEXT("x"), X) || !Args->TryGetNumberField(TEXT("y"), Y) || !Args->TryGetNumberField(TEXT("z"), Z))
		{
			return {true, TEXT("{\"error\":\"arguments x,y,z (meters) required\"}")};
		}
		Args->TryGetNumberField(TEXT("radius_m"), R);

		UWorld* World = GetGameWorld();
		if (!World)
		{
			return {true, TEXT("{\"error\":\"no active game world\"}")};
		}

		FString Result;
		RunOnGameThread([&World, X, Y, Z, R, &Result]()
		{
			AFGLightweightBuildableSubsystem* LW = AFGLightweightBuildableSubsystem::Get(World);
			if (!LW)
			{
				Result = TEXT("{\"error\":\"no lightweight subsystem\"}");
				return;
			}
			const FVector Target(X * 100.0, Y * 100.0, Z * 100.0);
			AActor* A = LW->AddInstanceConverterInstigator((float)(R * 100.0), nullptr, FTransform(Target));
			Result = A ? TEXT("{\"converter\":true}") : TEXT("{\"error\":\"converter not added\"}");
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	// List lightweight (instanced) buildables - foundations/walls/etc stored without actors.
	FMcpToolResult ToolLightweightList(const TSharedPtr<FJsonObject>& Args)
	{
		double X = 0, Y = 0, Z = 0, R = 50;
		if (!Args->TryGetNumberField(TEXT("x"), X) || !Args->TryGetNumberField(TEXT("y"), Y))
		{
			return {true, TEXT("{\"error\":\"arguments x,y required\"}")};
		}
		Args->TryGetNumberField(TEXT("z"), Z);
		Args->TryGetNumberField(TEXT("radius_m"), R);
		UWorld* World = GetGameWorld();
		if (!World)
		{
			return {true, TEXT("{\"error\":\"no active game world\"}")};
		}
		FString Result;
		RunOnGameThread([&World, X, Y, Z, R, &Result]()
		{
			AFGLightweightBuildableSubsystem* LW = AFGLightweightBuildableSubsystem::Get(World);
			if (!LW)
			{
				Result = TEXT("{\"error\":\"no lightweight subsystem\"}");
				return;
			}
			const FVector Target(X * 100.0, Y * 100.0, Z * 100.0);
			const double R2 = R * 100.0 * (R * 100.0);
			FString Items;
			int32 Total = 0;
			for (const auto& Kv : LW->GetAllLightweightBuildableInstances())
			{
				const FString Cls = Kv.Key ? Kv.Key->GetName() : TEXT("?");
				for (int32 i = 0; i < Kv.Value.Num(); ++i)
				{
					const FRuntimeBuildableInstanceData& D = Kv.Value[i];
					if (!D.BuiltWithRecipe) continue;
					const FVector L = D.Transform.GetTranslation();
					if (FVector::DistSquared(L, Target) > R2) continue;
					++Total;
					const FRotator Rot = D.Transform.Rotator();
					if (Items.Len() > 0) Items += TEXT(",");
					Items += FString::Printf(TEXT("{\"cls\":\"%s\",\"idx\":%d,\"x\":%.2f,\"y\":%.2f,\"z\":%.2f,\"yaw\":%.1f}"),
						*Cls, i, L.X / 100.0, L.Y / 100.0, L.Z / 100.0, Rot.Yaw);
				}
			}
			Result = FString::Printf(TEXT("{\"total\":%d,\"items\":[%s]}"), Total, *Items);
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	// The game keeps this to itself, but a derived type may name it.
	struct FBuildableAccess : AFGBuildable
	{
		static int32 RefundTimes(const AFGBuildable* Piece, const FFGDynamicStruct& Data)
		{
			return (Piece->*(&FBuildableAccess::GetDismantleRefundReturnsMultiplierForLightweight))(Data);
		}
	};

	// Remove the one foundation or wall of class `name` at x,y,z and give its parts back.
	FMcpToolResult ToolLightweightRemove(const TSharedPtr<FJsonObject>& Args)
	{
		double X = 0, Y = 0, Z = 0, R = 0.5;
		FString Name;
		if (!Args->TryGetNumberField(TEXT("x"), X) || !Args->TryGetNumberField(TEXT("y"), Y) || !Args->TryGetNumberField(TEXT("z"), Z) ||
			!Args->TryGetStringField(TEXT("name"), Name))
		{
			return {true, TEXT("{\"error\":\"arguments x,y,z,name required\"}")};
		}
		Args->TryGetNumberField(TEXT("radius_m"), R);
		UWorld* World = GetGameWorld();
		if (!World)
		{
			return {true, TEXT("{\"error\":\"no active game world\"}")};
		}
		FString Result;
		RunOnGameThread([&World, X, Y, Z, R, &Name, &Result]()
		{
			AFGLightweightBuildableSubsystem* LW = AFGLightweightBuildableSubsystem::Get(World);
			if (!LW)
			{
				Result = TEXT("{\"error\":\"no lightweight subsystem\"}");
				return;
			}
			const FVector Target(X * 100.0, Y * 100.0, Z * 100.0);
			double Best = FMath::Square(R * 100.0);
			TSubclassOf<AFGBuildable> Class = nullptr;
			TSubclassOf<UFGRecipe> Recipe = nullptr;
			int32 Index = INDEX_NONE, Times = 1;
			FFactoryCustomizationData Look;
			for (const auto& Kv : LW->GetAllLightweightBuildableInstances())
			{
				if (!Kv.Key || Kv.Key->GetName() != Name) continue;
				for (int32 i = 0; i < Kv.Value.Num(); ++i)
				{
					const FRuntimeBuildableInstanceData& D = Kv.Value[i];
					const double Away = FVector::DistSquared(D.Transform.GetTranslation(), Target);
					if (!D.BuiltWithRecipe || Away > Best) continue;
					Best = Away;
					Class = Kv.Key;
					Index = i;
					Recipe = D.BuiltWithRecipe;
					Look = D.CustomizationData;
					Times = FBuildableAccess::RefundTimes(Kv.Key.GetDefaultObject(), D.TypeSpecificData);
				}
			}
			if (Index == INDEX_NONE)
			{
				Result = TEXT("{\"error\":\"no such piece in radius\"}");
				return;
			}
			UFGInventoryComponent* Inv = PlayerInventory(World);
			TArray<FInventoryStack> Back;
			if (Inv && !Inv->GetNoBuildCost())
			{
				// Paint and another surface are paid on top of the piece itself.
				Back = FFactoryCustomizationData::GetCustomizationRefunds(World, Look);
				// So is the surface it comes with, which is not stored with the piece.
				const TSubclassOf<UFGCustomizationRecipe> Surface = UFGRecipe::GetMaterialCustomizationRecipe(Recipe);
				if (Surface && !Look.MaterialDesc)
				{
					for (const FItemAmount& P : Surface.GetDefaultObject()->GetIngredientsWithPartsCostMultiplier(World))
					{
						Back.Add(FInventoryStack(P.Amount, P.ItemClass));
					}
				}
				for (const FItemAmount& P : Recipe.GetDefaultObject()->GetIngredientsWithPartsCostMultiplier(World))
				{
					Back.Add(FInventoryStack(P.Amount * Times, P.ItemClass));
				}
				if (!Inv->HasEnoughSpaceForStacks(Back))
				{
					Result = TEXT("{\"error\":\"inventory full\"}");
					return;
				}
			}
			// This also clears the piece's entry. Clearing the entry first, as the original
			// mod did, leaves the piece standing because its instances can't be found anymore.
			LW->RemoveByInstanceIndex(Class, Index);
			if (Back.Num()) Inv->AddStacks(Back);
			FString Parts;
			for (const FInventoryStack& Stack : Back)
			{
				Parts += FString::Printf(TEXT("%s\"%s %d\""), Parts.IsEmpty() ? TEXT("") : TEXT(","),
					*GetNameSafe(Stack.Item.GetItemClass()), Stack.NumItems);
			}
			Result = FString::Printf(TEXT("{\"removed\":1,\"returned\":[%s]}"), *Parts);
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	FString ToText(const TSharedRef<FJsonObject>& Root)
	{
		FString Out;
		const TSharedRef<TJsonWriter<>> Writer = TJsonWriterFactory<>::Create(&Out);
		FJsonSerializer::Serialize(Root, Writer);
		return Out;
	}

	// Everything that fits in an inventory and that this world has unlocked or found.
	TSet<TSubclassOf<UFGItemDescriptor>> KnownItems(UWorld* World)
	{
		TSet<TSubclassOf<UFGItemDescriptor>> Known;
		if (const AFGRecipeManager* Recipes = AFGRecipeManager::Get(World))
		{
			for (const TSubclassOf<UFGRecipe>& Recipe : Recipes->GetAllAvailableRecipes())
			{
				if (!Recipe) continue;
				for (const FItemAmount& Product : UFGRecipe::GetProducts(Recipe)) Known.Add(Product.ItemClass);
			}
		}
		if (const AFGGameState* State = World->GetGameState<AFGGameState>())
		{
			Known.Append(State->GetAllPickedUpItems());
		}
		for (auto It = Known.CreateIterator(); It; ++It)
		{
			if (!*It || (*It)->IsChildOf(UFGBuildDescriptor::StaticClass()) ||
				UFGItemDescriptor::GetForm(*It) != EResourceForm::RF_SOLID || UFGItemDescriptor::GetStackSize(*It) < 1)
			{
				It.RemoveCurrent();
			}
		}
		return Known;
	}

	// The players in this world right now, and the items they can be given.
	FMcpToolResult ToolListPlayers()
	{
		UWorld* World = GetGameWorld();
		if (!World) return {true, TEXT("{\"error\":\"no active game world\"}")};
		FString Result;
		RunOnGameThread([&World, &Result]()
		{
			if (World->GetNetMode() == NM_Client)
			{
				Result = TEXT("{\"error\":\"Only the host of this world can give items.\"}");
				return;
			}
			TArray<TSharedPtr<FJsonValue>> Players, Items;
			for (FConstPlayerControllerIterator It = World->GetPlayerControllerIterator(); It; ++It)
			{
				const AFGPlayerController* PC = Cast<AFGPlayerController>(It->Get());
				if (!PC || !PC->PlayerState) continue;
				const TSharedRef<FJsonObject> One = MakeShared<FJsonObject>();
				One->SetNumberField(TEXT("id"), PC->PlayerState->GetPlayerId());
				One->SetStringField(TEXT("name"), PC->PlayerState->GetPlayerName());
				One->SetBoolField(TEXT("host"), PC->IsLocalController());
				Players.Add(MakeShared<FJsonValueObject>(One));
			}
			for (const TSubclassOf<UFGItemDescriptor>& Item : KnownItems(World))
			{
				const TSharedRef<FJsonObject> One = MakeShared<FJsonObject>();
				One->SetStringField(TEXT("id"), Item->GetName());
				One->SetStringField(TEXT("name"), UFGItemDescriptor::GetItemName(Item).ToString());
				One->SetNumberField(TEXT("stack"), UFGItemDescriptor::GetStackSize(Item));
				Items.Add(MakeShared<FJsonValueObject>(One));
			}
			const TSharedRef<FJsonObject> Root = MakeShared<FJsonObject>();
			Root->SetArrayField(TEXT("players"), Players);
			Root->SetArrayField(TEXT("items"), Items);
			Result = ToText(Root);
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	// Put items in the inventory of one player in this world: all of them, or none.
	FMcpToolResult ToolGivePlayer(const TSharedPtr<FJsonObject>& Args)
	{
		int32 Id = 0, Count = 0;
		FString Name;
		if (!Args->TryGetNumberField(TEXT("player"), Id) || !Args->TryGetStringField(TEXT("item"), Name) ||
			!Args->TryGetNumberField(TEXT("count"), Count) || Count < 1 || Count > 10000)
		{
			return {true, TEXT("{\"error\":\"arguments player, item and count (1 to 10000) required\"}")};
		}
		UWorld* World = GetGameWorld();
		if (!World) return {true, TEXT("{\"error\":\"no active game world\"}")};
		FString Result;
		RunOnGameThread([&World, Id, Count, &Name, &Result]()
		{
			if (World->GetNetMode() == NM_Client)
			{
				Result = TEXT("{\"error\":\"Only the host of this world can give items.\"}");
				return;
			}
			TSubclassOf<UFGItemDescriptor> Item;
			for (const TSubclassOf<UFGItemDescriptor>& Known : KnownItems(World))
			{
				if (Known->GetName() == Name) Item = Known;
			}
			if (!Item)
			{
				Result = TEXT("{\"error\":\"This item is not unlocked yet.\"}");
				return;
			}
			UFGInventoryComponent* Inv = nullptr;
			for (FConstPlayerControllerIterator It = World->GetPlayerControllerIterator(); It; ++It)
			{
				const AFGPlayerController* PC = Cast<AFGPlayerController>(It->Get());
				if (!PC || !PC->PlayerState || PC->PlayerState->GetPlayerId() != Id) continue;
				const AFGCharacterPlayer* Char = Cast<AFGCharacterPlayer>(PC->GetControlledCharacter());
				Inv = Char ? Char->GetInventory() : nullptr;
			}
			if (!Inv)
			{
				Result = TEXT("{\"error\":\"This player is not in the world right now.\"}");
				return;
			}
			TArray<FInventoryStack> Stacks;
			const int32 Size = UFGItemDescriptor::GetStackSize(Item);
			for (int32 Left = Count; Left > 0; Left -= Size) Stacks.Add(FInventoryStack(FMath::Min(Left, Size), Item));
			if (!Inv->HasEnoughSpaceForStacks(Stacks))
			{
				Result = TEXT("{\"error\":\"Not enough room in their inventory.\"}");
				return;
			}
			int32 Given = 0;
			for (const FInventoryStack& Stack : Stacks) Given += Inv->AddStack(Stack, true);
			Result = FString::Printf(TEXT("{\"given\":%d}"), Given);
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	TSubclassOf<UFGPowerShardDescriptor> PowerShard()
	{
		return LoadClass<UFGPowerShardDescriptor>(nullptr,
			TEXT("/Game/FactoryGame/Resource/Environment/Crystal/Desc_CrystalShard.Desc_CrystalShard_C"));
	}
	bool OverclockUnlocked(UWorld* World)
	{
		const AFGUnlockSubsystem* Unlocks = AFGUnlockSubsystem::Get(World);
		return Unlocks && Unlocks->GetIsBuildingOverclockUnlocked();
	}

	// How many power shards the player owns, and whether overclocking is unlocked.
	FMcpToolResult ToolPowerShards()
	{
		UWorld* World = GetGameWorld();
		if (!World) return {true, TEXT("{\"error\":\"no active game world\"}")};
		FString Result;
		RunOnGameThread([&World, &Result]()
		{
			const TSubclassOf<UFGPowerShardDescriptor> Shard = PowerShard();
			Result = FString::Printf(TEXT("{\"have\":%d,\"unlocked\":%s}"),
				Shard ? Owned(World, PlayerInventory(World), Shard) : 0,
				OverclockUnlocked(World) ? TEXT("true") : TEXT("false"));
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	// Puts power shards the player owns into the machine until it can reach this speed.
	// Returns why it could not, or nothing.
	FString AddShards(UWorld* World, AFGBuildableFactory* Machine, float Wanted)
	{
		APlayerController* PC = World->GetFirstPlayerController();
		AFGCharacterPlayer* Char = PC ? Cast<AFGCharacterPlayer>(PC->GetPawn()) : nullptr;
		UFGInventoryComponent* Inv = Char ? Char->GetInventory() : nullptr;
		const TSubclassOf<UFGPowerShardDescriptor> Shard = PowerShard();
		const float Each = Shard ? UFGPowerShardDescriptor::GetBoostValue(Shard) : 0.f;
		if (!Inv || Each <= 0.f) return TEXT("power shards not available");

		const int32 Needed = FMath::CeilToInt((Wanted - Machine->GetCurrentMaxPotential()) / Each - KINDA_SMALL_NUMBER);
		const int32 Have = Owned(World, Inv, Shard);
		if (Have < Needed) return FString::Printf(TEXT("needs %d more power shard%s"), Needed - Have, Needed - Have == 1 ? TEXT("") : TEXT("s"));

		const int32 Short = Needed - Inv->GetNumItems(Shard);
		if (Short > 0 && UFGInventoryLibrary::MoveItemFromCentralStorage(FItemAmount(Shard, Short), Inv) < Short)
		{
			return TEXT("inventory full");
		}
		// The game's own way of pasting settings onto a machine.
		TMap<EPowerShardType, TPair<TSubclassOf<UFGPowerShardDescriptor>, float>> Goal;
		Goal.Add(EPowerShardType::PST_Overclock, TPair<TSubclassOf<UFGPowerShardDescriptor>, float>(Shard, Wanted));
		TMap<EPowerShardType, float> Reached;
		Machine->TryFillPotentialInventory(Char, Goal, Reached, true);
		const float* Possible = Reached.Find(EPowerShardType::PST_Overclock);
		if (!Possible || *Possible < Wanted - KINDA_SMALL_NUMBER) return TEXT("the machine can't run this fast");
		Reached.Empty();
		Machine->TryFillPotentialInventory(Char, Goal, Reached, false);
		return FString();
	}

	// Set the clock speed of the machine at x,y,z, with the player's power shards if it needs them.
	FMcpToolResult ToolSetClock(const TSharedPtr<FJsonObject>& Args)
	{
		double X = 0, Y = 0, Z = 0, Percent = 0, R = 1.0;
		if (!Args->TryGetNumberField(TEXT("x"), X) || !Args->TryGetNumberField(TEXT("y"), Y) || !Args->TryGetNumberField(TEXT("z"), Z) ||
			!Args->TryGetNumberField(TEXT("percent"), Percent))
		{
			return {true, TEXT("{\"error\":\"arguments x,y,z,percent required\"}")};
		}
		Args->TryGetNumberField(TEXT("radius_m"), R);
		UWorld* World = GetGameWorld();
		if (!World) return {true, TEXT("{\"error\":\"no active game world\"}")};
		FString Result;
		RunOnGameThread([&World, X, Y, Z, Percent, R, &Result]()
		{
			if (!OverclockUnlocked(World))
			{
				Result = TEXT("{\"error\":\"overclocking is not unlocked yet\"}");
				return;
			}
			const FVector Target(X * 100.0, Y * 100.0, Z * 100.0);
			AFGBuildableFactory* Machine = nullptr;
			double Best = FMath::Square(R * 100.0);
			for (TActorIterator<AFGBuildableFactory> It(World); It; ++It)
			{
				if (!IsValid(*It) || !It->GetCanChangePotential()) continue;
				const double Away = FVector::DistSquared(It->GetActorLocation(), Target);
				if (Away > Best) continue;
				Best = Away;
				Machine = *It;
			}
			if (!Machine)
			{
				Result = TEXT("{\"error\":\"no machine in radius\"}");
				return;
			}
			const float Wanted = Percent / 100.0;
			if (Wanted > Machine->GetCurrentMaxPotential() + KINDA_SMALL_NUMBER)
			{
				const FString Why = AddShards(World, Machine, Wanted);
				if (!Why.IsEmpty())
				{
					Result = FString::Printf(TEXT("{\"error\":\"%s\"}"), *Why);
					return;
				}
			}
			if (Wanted < Machine->GetCurrentMinPotential() || Wanted > Machine->GetCurrentMaxPotential() + KINDA_SMALL_NUMBER)
			{
				Result = TEXT("{\"error\":\"clock speed out of range\"}");
				return;
			}
			Machine->SetPendingPotential(Wanted);
			Result = FString::Printf(TEXT("{\"clock\":%.4f}"), Machine->GetPendingPotential() * 100.f);
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	FMcpToolResult ToolTeleportPlayer(const TSharedPtr<FJsonObject>& Args, bool bStop = false)
	{
		double X = 0, Y = 0, Z = 0;
		if (!Args->TryGetNumberField(TEXT("x"), X) || !Args->TryGetNumberField(TEXT("y"), Y) || !Args->TryGetNumberField(TEXT("z"), Z))
		{
			return {true, TEXT("{\"error\":\"arguments x,y,z (meters) required\"}")};
		}

		UWorld* World = GetGameWorld();
		if (!World)
		{
			return {true, TEXT("{\"error\":\"no active game world\"}")};
		}

		FString Result;
		RunOnGameThread([&World, X, Y, Z, bStop, &Result]()
		{
			APlayerController* PC = World->GetFirstPlayerController();
			APawn* Pawn = PC ? PC->GetPawn() : nullptr;
			if (bStop && !Cast<AFGCharacterPlayer>(Pawn))
			{
				Result = TEXT("{\"error\":\"Get out of the vehicle first.\"}");
				return;
			}
			if (!Pawn)
			{
				Result = TEXT("{\"error\":\"no player pawn\"}");
				return;
			}
			const FVector Target(X * 100.0, Y * 100.0, Z * 100.0);
			FHitResult Hit;
			const bool bOk = Pawn->K2_SetActorLocation(Target, false, Hit, true);
			// Without this, the speed of a fall is kept and the landing hurts.
			UPawnMovementComponent* Movement = Pawn->GetMovementComponent();
			if (bStop && Movement) Movement->StopMovementImmediately();
			Result = bOk ? TEXT("{\"ok\":true}") : TEXT("{\"error\":\"move blocked\"}");
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}
}

FMcpToolResult ToolSpawnBuildable(const TSharedPtr<FJsonObject>& Args)
{
	FString Query;
	if (!Args->TryGetStringField(TEXT("query"), Query) || Query.IsEmpty())
		return {true, TEXT("{\"error\":\"query (class name substring, e.g. Build_Hub_C) required\"}")};
	double X = 0, Y = 0, Z = 0, Yaw = 0;
	Args->TryGetNumberField(TEXT("x"), X);
	Args->TryGetNumberField(TEXT("y"), Y);
	Args->TryGetNumberField(TEXT("z"), Z);
	Args->TryGetNumberField(TEXT("yaw"), Yaw);
	// Floor holes need to know how thick the floor is, or both their rings end up inside it.
	double Thickness = 0;
	Args->TryGetNumberField(TEXT("thickness_m"), Thickness);

	UWorld* World = GetGameWorld();
	if (!World) return {true, TEXT("{\"error\":\"no active game world\"}")};
	FString Result;
	RunOnGameThread([&World, Query, X, Y, Z, Yaw, Thickness, &Result]()
	{
		TArray<FString> Near;
		UClass* Cls = FindClassByPattern(AFGBuildable::StaticClass(), Query, Near);
		if (!Cls)
		{
			FString NearJ;
			for (int32 i = 0; i < Near.Num(); ++i)
			{
				if (i) NearJ += TEXT(",");
				NearJ += FString::Printf(TEXT("\"%s\""), *Near[i]);
			}
			Result = FString::Printf(TEXT("{\"error\":\"buildable class not found for '%s'\",\"near\":[%s]}"), *Query, *NearJ);
			return;
		}
		FTransform T(FRotator(0.0, Yaw, 0.0), FVector(X * 100.0, Y * 100.0, Z * 100.0));
		AFGBuildableSubsystem* BS = AFGBuildableSubsystem::Get(World);
		AFGBuildable* B = nullptr;
		if (BS)
		{
			B = BS->BeginSpawnBuildable(Cls, T);
			if (AFGBuildablePassthroughBase* Hole = Cast<AFGBuildablePassthroughBase>(B); Hole && Thickness > 0)
			{
				Hole->SetSnappedBuildingThickness_BeforeBeginPlay(Thickness * 100);
			}
			if (B) UGameplayStatics::FinishSpawningActor(B, T);
		}
		if (!B)
		{
			B = World->SpawnActorDeferred<AFGBuildable>(Cls, T, nullptr, nullptr, ESpawnActorCollisionHandlingMethod::AlwaysSpawn);
			if (B) UGameplayStatics::FinishSpawningActor(B, T);
		}
		const FVector L = B->GetActorLocation();
		Result = FString::Printf(TEXT("{\"spawned\":\"%s\",\"at\":{\"x\":%.1f,\"y\":%.1f,\"z\":%.1f},\"root\":%s}"),
			*B->GetClass()->GetName(), L.X / 100.0, L.Y / 100.0, L.Z / 100.0,
			B->GetRootComponent() ? TEXT("true") : TEXT("false"));
	});
	return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
}

FMcpToolResult ToolMoveBuildable(const TSharedPtr<FJsonObject>& Args)
{
	FString NameFilter;
	if (!Args->TryGetStringField(TEXT("name"), NameFilter) || NameFilter.IsEmpty())
		return {true, TEXT("{\"error\":\"name filter required\"}")};
	double NX = 0, NY = 0, NZ = 0, X = 0, Y = 0, Z = 0;
	Args->TryGetNumberField(TEXT("near_x"), NX);
	Args->TryGetNumberField(TEXT("near_y"), NY);
	Args->TryGetNumberField(TEXT("near_z"), NZ);
	double Radius = 500.0;
	Args->TryGetNumberField(TEXT("radius_m"), Radius);
	bool bDestroy = false;
	Args->TryGetBoolField(TEXT("destroy"), bDestroy);
	if (!Args->TryGetNumberField(TEXT("x"), X) || !Args->TryGetNumberField(TEXT("y"), Y) || !Args->TryGetNumberField(TEXT("z"), Z))
		return {true, TEXT("{\"error\":\"target x,y,z required\"}")};
	UWorld* World = GetGameWorld();
	if (!World) return {true, TEXT("{\"error\":\"no active game world\"}")};
	FString Result;
	RunOnGameThread([&World, NameFilter, NX, NY, NZ, Radius, X, Y, Z, bDestroy, &Result]()
	{
		const FVector Center(NX * 100.0, NY * 100.0, NZ * 100.0);
		const FString F = LowerUnicode(NameFilter);
		AFGBuildable* Best = nullptr;
		float BestD = TNumericLimits<float>::Max();
		for (TActorIterator<AFGBuildable> It(World); It; ++It)
		{
			if (!*It || !IsValid(*It) || (*It)->IsValidLowLevelFast(true) == false) continue;
			AFGBuildable* B = *It;
			if (!B || !IsValid(B) || B->IsValidLowLevelFast(true) == false) continue;
			if (!LowerUnicode(B->GetClass()->GetName()).Contains(F)) continue;
			const float D = FVector::Dist(B->GetActorLocation(), Center);
			if (D < BestD && D < Radius * 100.0) { BestD = D; Best = B; }
		}
		if (!Best)
		{
			Result = TEXT("{\"error\":\"no matching buildable near\"}");
			return;
		}
		const FVector To(X * 100.0, Y * 100.0, Z * 100.0);
		FHitResult IgnoreHit;
		const bool bMoved = Best->K2_SetActorLocationAndRotation(To, Best->GetActorRotation(), false, IgnoreHit, true);
		if (bDestroy)
		{
			Best->K2_DestroyActor();
			Result = TEXT("{\"destroyed\":true}");
			return;
		}
		const FVector L = Best->GetActorLocation();
		Result = FString::Printf(TEXT("{\"moved\":%s,\"class\":\"%s\",\"from_d_m\":%.1f,\"at\":{\"x\":%.2f,\"y\":%.2f,\"z\":%.2f}}"),
			bMoved ? TEXT("true") : TEXT("false"), *Best->GetClass()->GetName(), BestD / 100.0, L.X / 100.0, L.Y / 100.0, L.Z / 100.0);
	});
	return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
}

FMcpToolResult ToolSetPhase(const TSharedPtr<FJsonObject>& Args)
{
	double Index = 0;
	if (!Args->TryGetNumberField(TEXT("index"), Index))
		return {true, TEXT("{\"error\":\"index (game phase number) required\"}")};

	UWorld* World = GetGameWorld();
	if (!World) return {true, TEXT("{\"error\":\"no active game world\"}")};
	FString Result;
	RunOnGameThread([&World, Index, &Result]()
	{
		AFGGamePhaseManager* PM = AFGGamePhaseManager::Get(World);
		if (!PM)
		{
			Result = TEXT("{\"error\":\"phase manager unavailable\"}");
			return;
		}
		const bool bOk = PM->SetGamePhaseFromGamePhaseIndex((int32)Index);
		const int32 After = PM->GetGamePhaseIndexFromGamePhase(PM->GetCurrentGamePhase());
		Result = FString::Printf(TEXT("{\"ok\":%s,\"wanted\":%d,\"after\":%d}"),
			bOk ? TEXT("true") : TEXT("false"), (int32)Index, After);
	});
	return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
}


	FMcpToolResult ToolListTrains(const TSharedPtr<FJsonObject>& Args)
	{
		UWorld* World = GetGameWorld();
		if (!World)
		{
			return {true, TEXT("{\"error\":\"no active game world\"}")};
		}
		int32 Limit = 50;
		Args->TryGetNumberField(TEXT("limit"), Limit);

		FString Result;
		RunOnGameThread([&World, Limit, &Result]()
		{
			AFGRailroadSubsystem* RS = AFGRailroadSubsystem::Get(World);
			if (!RS)
			{
				Result = TEXT("{\"error\":\"no railroad subsystem found\"}");
				return;
			}

			TArray<AFGTrain*> AllTrains;
			RS->GetAllTrains(AllTrains);

			TArray<TSharedPtr<FJsonValue>> TrainItems;
			for (AFGTrain* Train : AllTrains)
			{
				if (!Train || !IsValid(Train)) continue;
				if (TrainItems.Num() >= Limit) break;

				TSharedRef<FJsonObject> TrainObj = MakeShared<FJsonObject>();
				TrainObj->SetStringField(TEXT("name"), Train->GetTrainName().ToString());
				TrainObj->SetBoolField(TEXT("isSelfDriving"), Train->IsSelfDrivingEnabled());

				// Locomotives / Vehicles
				TArray<TSharedPtr<FJsonValue>> VehiclesArr;
				if (AFGLocomotive* Master = Train->GetMultipleUnitMaster())
				{
					if (IsValid(Master))
					{
						const FVector Loc = Master->GetActorLocation();
						TSharedRef<FJsonObject> VObj = MakeShared<FJsonObject>();
						VObj->SetStringField(TEXT("class"), Master->GetClass()->GetName());
						VObj->SetNumberField(TEXT("x"), Loc.X / 100.0);
						VObj->SetNumberField(TEXT("y"), Loc.Y / 100.0);
						VObj->SetNumberField(TEXT("z"), Loc.Z / 100.0);
						VehiclesArr.Add(MakeShared<FJsonValueObject>(VObj));
					}
				}
				TrainObj->SetArrayField(TEXT("vehicles"), VehiclesArr);

				// Timetable
				AFGRailroadTimeTable* TT = Train->GetTimeTable();
				if (TT)
				{
					TrainObj->SetNumberField(TEXT("currentStop"), TT->GetCurrentStop());
					TArray<FTimeTableStop> Stops;
					TT->GetStops(Stops);
					TArray<TSharedPtr<FJsonValue>> StopsArr;
					for (int32 i = 0; i < Stops.Num(); ++i)
					{
						const FTimeTableStop& Stop = Stops[i];
						TSharedRef<FJsonObject> StopObj = MakeShared<FJsonObject>();
						StopObj->SetNumberField(TEXT("index"), i);
						FString StationName = TEXT("Unknown");
						if (Stop.Station && IsValid(Stop.Station))
						{
							StationName = Stop.Station->GetStationName().ToString();
							const FVector SLoc = Stop.Station->GetActorLocation();
							StopObj->SetNumberField(TEXT("x"), SLoc.X / 100.0);
							StopObj->SetNumberField(TEXT("y"), SLoc.Y / 100.0);
							StopObj->SetNumberField(TEXT("z"), SLoc.Z / 100.0);
						}
						StopObj->SetStringField(TEXT("stationName"), StationName);
						StopObj->SetNumberField(TEXT("rule"), (int32)Stop.DockingRuleSet.DockingDefinition);
						StopObj->SetNumberField(TEXT("duration"), Stop.DockingRuleSet.DockForDuration);
						StopsArr.Add(MakeShared<FJsonValueObject>(StopObj));
					}
					TrainObj->SetArrayField(TEXT("stops"), StopsArr);
				}
				else
				{
					TrainObj->SetArrayField(TEXT("stops"), TArray<TSharedPtr<FJsonValue>>());
				}

				TrainItems.Add(MakeShared<FJsonValueObject>(TrainObj));
			}

			TSharedRef<FJsonObject> Root = MakeShared<FJsonObject>();
			Root->SetNumberField(TEXT("totalTrains"), AllTrains.Num());
			Root->SetArrayField(TEXT("trains"), TrainItems);

			FString Out;
			TSharedRef<TJsonWriter<>> Writer = TJsonWriterFactory<>::Create(&Out);
			FJsonSerializer::Serialize(Root, Writer);
			Result = MoveTemp(Out);
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	FMcpToolResult ToolSetTrainTimetable(const TSharedPtr<FJsonObject>& Args)
	{
		UWorld* World = GetGameWorld();
		if (!World)
		{
			return {true, TEXT("{\"error\":\"no active game world\"}")};
		}

		FString TrainName;
		Args->TryGetStringField(TEXT("train_name"), TrainName);
		double NX = 0.0, NY = 0.0, NZ = 0.0, Radius = 100.0;
		const bool bNear = Args->TryGetNumberField(TEXT("near_x"), NX)
			&& Args->TryGetNumberField(TEXT("near_y"), NY)
			&& Args->TryGetNumberField(TEXT("near_z"), NZ);
		Args->TryGetNumberField(TEXT("radius_m"), Radius);

		bool bSelfDriving = false;
		const bool bHasSelfDriving = Args->TryGetBoolField(TEXT("self_driving"), bSelfDriving);

		const TArray<TSharedPtr<FJsonValue>>* StopsJson = nullptr;
		Args->TryGetArrayField(TEXT("stops"), StopsJson);

		FString Result;
		RunOnGameThread([&World, TrainName, bNear, NX, NY, NZ, Radius, bHasSelfDriving, bSelfDriving, StopsJson, &Result]()
		{
			AFGRailroadSubsystem* RS = AFGRailroadSubsystem::Get(World);
			if (!RS)
			{
				Result = TEXT("{\"error\":\"no railroad subsystem\"}");
				return;
			}

			TArray<AFGTrain*> AllTrains;
			RS->GetAllTrains(AllTrains);

			// Find target train
			AFGTrain* TargetTrain = nullptr;
			const FVector NearPos(NX * 100.0, NY * 100.0, NZ * 100.0);
			float BestDistSq = (Radius * 100.0) * (Radius * 100.0);

			for (AFGTrain* T : AllTrains)
			{
				if (!T || !IsValid(T)) continue;
				if (!TrainName.IsEmpty() && T->GetTrainName().ToString().Contains(TrainName))
				{
					TargetTrain = T;
					break;
				}
				if (bNear)
				{
					for (const TObjectPtr<AFGRailroadVehicle>& V : T->mConsistData.Vehicles)
					{
						if (!V || !IsValid(V.Get())) continue;
						const float DistSq = FVector::DistSquared(V->GetActorLocation(), NearPos);
						if (DistSq < BestDistSq)
						{
							BestDistSq = DistSq;
							TargetTrain = T;
						}
					}
					if (AFGLocomotive* Master = T->GetMultipleUnitMaster())
					{
						const float DistSq = FVector::DistSquared(Master->GetActorLocation(), NearPos);
						if (DistSq < BestDistSq)
						{
							BestDistSq = DistSq;
							TargetTrain = T;
						}
					}
				}
			}

			if (!TargetTrain)
			{
				Result = TEXT("{\"error\":\"no matching train found\"}");
				return;
			}

			AFGRailroadTimeTable* TT = TargetTrain->GetTimeTable();
			if (!TT)
			{
				TT = TargetTrain->NewTimeTable();
			}
			if (!TT)
			{
				Result = TEXT("{\"error\":\"failed to get or create timetable for train\"}");
				return;
			}

			// Collect all stations in world to resolve station names / coordinates
			TArray<AFGTrainStationIdentifier*> AllStations;
			RS->GetAllTrainStations(AllStations);

			if (StopsJson)
			{
				TArray<FTimeTableStop> NewStops;
				for (const TSharedPtr<FJsonValue>& StopVal : *StopsJson)
				{
					const TSharedPtr<FJsonObject> StopObj = StopVal->AsObject();
					if (!StopObj.IsValid()) continue;

					FString StationName;
					StopObj->TryGetStringField(TEXT("station_name"), StationName);
					double SX = 0.0, SY = 0.0, SZ = 0.0;
					const bool bStopNear = StopObj->TryGetNumberField(TEXT("near_x"), SX)
						&& StopObj->TryGetNumberField(TEXT("near_y"), SY)
						&& StopObj->TryGetNumberField(TEXT("near_z"), SZ);

					AFGTrainStationIdentifier* BestStation = nullptr;
					float BestStationDistSq = 1e12f;

					for (AFGTrainStationIdentifier* St : AllStations)
					{
						if (!St || !IsValid(St)) continue;
						if (!StationName.IsEmpty() && St->GetStationName().ToString().Contains(StationName))
						{
							BestStation = St;
							break;
						}
						if (bStopNear)
						{
							const float DSq = FVector::DistSquared(St->GetActorLocation(), FVector(SX * 100.0, SY * 100.0, SZ * 100.0));
							if (DSq < BestStationDistSq)
							{
								BestStationDistSq = DSq;
								BestStation = St;
							}
						}
					}

					if (!BestStation)
					{
						Result = FString::Printf(TEXT("{\"error\":\"station not found: %s\"}"), *StationName);
						return;
					}

					FTimeTableStop Stop;
					Stop.Station = BestStation;

					FString RuleStr;
					StopObj->TryGetStringField(TEXT("rule"), RuleStr);
					double Duration = 0.0;
					StopObj->TryGetNumberField(TEXT("duration"), Duration);

					Stop.DockingRuleSet.DockForDuration = Duration;
					if (RuleStr == TEXT("full") || RuleStr == TEXT("fully_load_unload"))
					{
						Stop.DockingRuleSet.DockingDefinition = ETrainDockingDefinition::TDD_FullyLoadUnload;
					}
					else
					{
						Stop.DockingRuleSet.DockingDefinition = ETrainDockingDefinition::TDD_LoadUnloadOnce;
					}

					NewStops.Add(Stop);
				}

				TT->SetStops(NewStops);
			}

			if (bHasSelfDriving)
			{
				TargetTrain->SetSelfDrivingEnabled(bSelfDriving);
			}

			TSharedRef<FJsonObject> Resp = MakeShared<FJsonObject>();
			Resp->SetBoolField(TEXT("ok"), true);
			Resp->SetStringField(TEXT("trainName"), TargetTrain->GetTrainName().ToString());
			Resp->SetBoolField(TEXT("isSelfDriving"), TargetTrain->IsSelfDrivingEnabled());
			Resp->SetNumberField(TEXT("numStops"), TT->GetNumStops());

			FString Out;
			TSharedRef<TJsonWriter<>> Writer = TJsonWriterFactory<>::Create(&Out);
			FJsonSerializer::Serialize(Resp, Writer);
			Result = MoveTemp(Out);
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

	FMcpToolResult ToolSetTrainSelfDriving(const TSharedPtr<FJsonObject>& Args)
	{
		UWorld* World = GetGameWorld();
		if (!World)
		{
			return {true, TEXT("{\"error\":\"no active game world\"}")};
		}

		FString TrainName;
		Args->TryGetStringField(TEXT("train_name"), TrainName);
		bool bEnable = true;
		Args->TryGetBoolField(TEXT("enabled"), bEnable);

		FString Result;
		RunOnGameThread([&World, TrainName, bEnable, &Result]()
		{
			AFGRailroadSubsystem* RS = AFGRailroadSubsystem::Get(World);
			if (!RS)
			{
				Result = TEXT("{\"error\":\"no railroad subsystem\"}");
				return;
			}

			TArray<AFGTrain*> AllTrains;
			RS->GetAllTrains(AllTrains);

			AFGTrain* TargetTrain = nullptr;
			for (AFGTrain* T : AllTrains)
			{
				if (T && IsValid(T) && T->GetTrainName().ToString().Contains(TrainName))
				{
					TargetTrain = T;
					break;
				}
			}

			if (!TargetTrain)
			{
				Result = TEXT("{\"error\":\"no matching train found\"}");
				return;
			}

			TargetTrain->SetSelfDrivingEnabled(bEnable);

			Result = FString::Printf(TEXT("{\"ok\":true,\"trainName\":\"%s\",\"isSelfDriving\":%s}"),
				*TargetTrain->GetTrainName().ToString(),
				TargetTrain->IsSelfDrivingEnabled() ? TEXT("true") : TEXT("false"));
		});
		return Result.IsEmpty() ? FMcpToolResult{true, TEXT("{\"error\":\"game thread timeout\"}")} : FMcpToolResult{false, Result};
	}

FString FMcpTools::GetToolsListJson()
{
	static const TCHAR* ToolsJsonA = LR"json([
	{"name":"get_game_info","description":"Current map name and world time.","inputSchema":{"type":"object","properties":{}}},
	{"name":"get_player_state","description":"Player position (meters), yaw, health, velocity.","inputSchema":{"type":"object","properties":{}}},
	{"name":"list_buildables","description":"List built machines/structures with class and location. Args: max (int, default 100).","inputSchema":{"type":"object","properties":{"max":{"type":"integer"}}}},
	{"name":"get_buildables_summary","description":"Histogram of all built objects grouped by class name, sorted by count.","inputSchema":{"type":"object","properties":{}}},
	{"name":"find_buildables","description":"Find buildables by class-name substring and/or radius around a point (meters). Args: name (string), near_x/near_y/near_z (numbers), radius_m (default 100), limit (default 50).","inputSchema":{"type":"object","properties":{"name":{"type":"string"},"near_x":{"type":"number"},"near_y":{"type":"number"},"near_z":{"type":"number"},"radius_m":{"type":"number"},"limit":{"type":"integer"}}}},
	{"name":"get_player_inventory","description":"Player inventory: item display names and counts, total slots.","inputSchema":{"type":"object","properties":{}}},
	{"name":"set_recipe","description":"Set production recipe on nearest manufacturer to point by product name (localized substring), or by recipe: the exact recipe name, for alternates. Args: x,y,z (meters), product or recipe, radius_m (default 10).","inputSchema":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"},"product":{"type":"string"},"recipe":{"type":"string"},"radius_m":{"type":"number"}},"required":["x","y","z"]}},
	{"name":"get_ground_z","description":"Terrain/building surface Z (meters) at x,y via down-ward trace. Args: x,y (meters).","inputSchema":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"}},"required":["x","y"]}},
	{"name":"resource_node","description":"Inspect nearest resource node: occupied flag, fix_miner assigns the node to a nearby spawned miner (vanilla SetResourceNode path). Args: x, y (meters), radius_m (default 40), clear_occupied (bool), fix_miner (bool), step (int, diagnostics).","inputSchema":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"radius_m":{"type":"number"},"clear_occupied":{"type":"boolean"},"fix_miner":{"type":"boolean"}},"required":["x","y"]}},
	{"name":"get_resource_nodes","description":"Resource nodes: resource name, purity (Impure/Normal/Pure), location in meters. Args: limit (default 60).","inputSchema":{"type":"object","properties":{"limit":{"type":"integer"}}}},
	{"name":"list_recipes","description":"Game crafting/build recipes (products + ingredients with display names; buildable recipes marked with hologram class). Args: item (substring filter on product names, e.g. 'conveyor'), limit (default 40).","inputSchema":{"type":"object","properties":{"item":{"type":"string"},"limit":{"type":"integer"}}}},
	{"name":"go_to","description":"Move the player on foot to x,y,z in meters and stop any fall.","inputSchema":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"]}},
	{"name":"teleport_player","description":"Teleport the player to x,y,z in meters.","inputSchema":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"]}},
	{"name":"lightweight_convert","description":"Convert lightweight instanced buildables (foundations!) into real actors within radius of a point.","inputSchema":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"},"radius_m":{"type":"number"}},"required":["x","y","z"]}},
	{"name":"lightweight_list","description":"List lightweight instanced buildables (foundations/walls) near x,y within radius_m: class, index, position.","inputSchema":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"},"radius_m":{"type":"number"}},"required":["x","y"]}},
	{"name":"lightweight_remove","description":"Remove the one foundation or wall of class name at x,y,z and return its parts.","inputSchema":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"},"name":{"type":"string"},"radius_m":{"type":"number"}},"required":["x","y","z","name"]}},
	{"name":"list_roads","description":"Roads of the Road Maker mod near x,y within radius_m: class and points [x,y,z,tx,ty,tz] along the middle.","inputSchema":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"radius_m":{"type":"number"}},"required":["x","y"]}},
	{"name":"build_road","description":"Build a curved road with the Road Maker mod. width 1 to 4, points [{x,y,z,tx,ty,tz}] in meters with the direction of the curve at each. exact false lets Road Maker choose the curve. dry_run only checks.","inputSchema":{"type":"object","properties":{"width":{"type":"number"},"points":{"type":"array","items":{"type":"object"}},"exact":{"type":"boolean"},"dry_run":{"type":"boolean"}},"required":["width","points"]}},
	{"name":"list_players","description":"The players in the hosted world (id, name, host) and the unlocked items they can be given.","inputSchema":{"type":"object","properties":{}}},
	{"name":"give_player","description":"Put unlocked items in a player's inventory: all of them, or none when there is no room. Takes ids from list_players.","inputSchema":{"type":"object","properties":{"player":{"type":"number"},"item":{"type":"string"},"count":{"type":"number"}},"required":["player","item","count"]}},
	{"name":"get_power_shards","description":"How many power shards the player owns (inventory and depot), and whether overclocking is unlocked.","inputSchema":{"type":"object","properties":{}}},
	{"name":"set_clock","description":"Set the clock speed in percent of the machine at x,y,z. Uses the player's power shards when needed.","inputSchema":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"},"percent":{"type":"number"},"radius_m":{"type":"number"}},"required":["x","y","z","percent"]}},
	{"name":"spawn_buildable","description":"Spawn a buildable class directly (for special classes with no build recipe, e.g. Build_Hub_C). Args: query (exact class name preferred), x,y,z (meters), yaw (deg), thickness_m (floor holes only: the floor's thickness, with z in its middle).","inputSchema":{"type":"object","properties":{"query":{"type":"string"},"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"},"yaw":{"type":"number"},"thickness_m":{"type":"number"}},"required":["query"]}},
	{"name":"move_buildable","description":"Move the nearest buildable whose class contains 'name' (from near_x/y/z within radius_m) to x,y,z. Useful for relocating stasis-parked buildables. Args: name, near_x,near_y,near_z, radius_m, x,y,z.","inputSchema":{"type":"object","properties":{"name":{"type":"string"},"near_x":{"type":"number"},"near_y":{"type":"number"},"near_z":{"type":"number"},"radius_m":{"type":"number"},"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["name","x","y","z"]}},
)json";
	static const TCHAR* ToolsJsonA2 = LR"json(
	{"name":"build_curved_glass","description":"A glass wall that follows a curve. x,y centre of the curve, z foot of the wall, radius, from_deg, to_deg (at most 180 apart), height, in meters. glass and frame: optional game material paths.","inputSchema":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"},"radius":{"type":"number"},"from_deg":{"type":"number"},"to_deg":{"type":"number"},"height":{"type":"number"},"glass":{"type":"string"},"frame":{"type":"string"}},"required":["x","y","z","radius","from_deg","to_deg","height"]}},
	{"name":"swap_glass","description":"Replace frame glass walls and curved glass within radius_m of x,y,z by panes of the Modular Glass mod, same place and size. At most limit (default 20, max 50) per call. dry_run only counts.","inputSchema":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"},"radius_m":{"type":"number"},"limit":{"type":"integer"},"dry_run":{"type":"boolean"}},"required":["x","y","z","radius_m"]}},
	{"name":"build_floor_hole","description":"The finished plate around a lift or pipe that goes through a floor. x,y and z of the floor's top in meters. query: Desc_FoundationPassthrough_Lift_C (default) or Desc_FoundationPassthrough_Pipe_C. dry_run only checks.","inputSchema":{"type":"object","properties":{"query":{"type":"string"},"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"},"yaw":{"type":"number"},"dry_run":{"type":"boolean"}},"required":["x","y","z"]}},
	{"name":"build_pipe","description":"A pipe for fluids. from and to {x,y,z} in meters. Ends within snap_m (default 1) of a free pipe port join it. mode: straight, curve, 2d or rise (flat first, then straight up). Ports are listed under pipes in get_machine_status.","inputSchema":{"type":"object","properties":{"query":{"type":"string"},"from":{"type":"object"},"to":{"type":"object"},"mode":{"type":"string"},"snap_m":{"type":"number"},"dry_run":{"type":"boolean"}},"required":["from","to"]}},
	{"name":"build_lift","description":"A conveyor lift from where parts go in to where they come out, straight up or down. from {x,y,z,yaw}, to {z,yaw} in meters. Ends within snap_m (default 1) of a free connector join it. query picks the lift, dry_run only checks.","inputSchema":{"type":"object","properties":{"query":{"type":"string"},"from":{"type":"object"},"to":{"type":"object"},"snap_m":{"type":"number"},"dry_run":{"type":"boolean"}},"required":["from","to"]}},
	{"name":"build_beam","description":"Build a beam or column from one place to another. query (e.g. Desc_Beam_Concrete_C), from {x,y,z}, to {x,y,z} in meters. turn spins it around its own length, in degrees. dry_run only checks.","inputSchema":{"type":"object","properties":{"query":{"type":"string"},"turn":{"type":"number"},"from":{"type":"object"},"to":{"type":"object"},"dry_run":{"type":"boolean"}},"required":["query","from","to"]}},
	{"name":"clear_plants","description":"Remove trees, bushes and grass that give leaves, wood, mycelia or petals, and keep those while there is room. They do not grow back. areas [{x,y,low,high,half}] in meters: squares of half to each side between two heights. dry_run only counts.","inputSchema":{"type":"object","properties":{"areas":{"type":"array","items":{"type":"object"}},"dry_run":{"type":"boolean"}},"required":["areas"]}},
	{"name":"set_phase","description":"Set the game phase (legit advanced game rule, unlocks research trees up to that phase). Args: index (0-based phase number).","inputSchema":{"type":"object","properties":{"index":{"type":"integer"}},"required":["index"]}},
	{"name":"give_item","description":"Give items to the player inventory (or nearest storage at storage_x/y/z). Args: item (display name like 'Steel Ingot' or class), count (default 1, max 10000), optional storage_x/storage_y/storage_z.","inputSchema":{"type":"object","properties":{"item":{"type":"string"},"count":{"type":"integer"},"storage_x":{"type":"number"},"storage_y":{"type":"number"},"storage_z":{"type":"number"}},"required":["item"]}},
	{"name":"build","description":"Build through the game's hologram pipeline exactly like a player: recipe match -> hologram placement/snapping/ground adjust -> game validates (clearance, floor, materials) -> Construct. Consumes cost from player inventory. Args: query (product display name or class substring, e.g. 'Smelter', 'Foundation'), x,y,z (meters), yaw (deg), grid (number: snap x,y to world-grid cell centers, use 8 for foundations), flat_z (number meters: force the whole piece onto one absolute Z plane, level floors over uneven terrain), dry_run (bool: run full placement+validation, report valid/reasons WITHOUT constructing).","inputSchema":{"type":"object","properties":{"query":{"type":"string"},"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"},"yaw":{"type":"number"},"grid":{"type":"number"},"flat_z":{"type":"number"},"dry_run":{"type":"boolean"}},"required":["query","x","y","z"]}},
	{"name":"build_belt","description":"Lay a conveyor like a player: belt hologram snaps to OUTPUT connector near from_* and INPUT connector near to_*, game routes the spline (bends, inclines, support poles) and connects both ends itself. Args: from_x,from_y,from_z,to_x,to_y,to_z (meters), radius_m (default 6), query (belt product name, default 'Conveyor Belt Mk1'), mode ('straight' = game orthogonal build mode, only 90-degree corners; 'curve' = free spline mode; both native in-game modes), via ([{x,y,z}] meters: intermediate anchors clicked before finishing, use with curve for multi-bend runs), max_steps (default 10), dry_run (bool)).","inputSchema":{"type":"object","properties":{"from_x":{"type":"number"},"from_y":{"type":"number"},"from_z":{"type":"number"},"to_x":{"type":"number"},"to_y":{"type":"number"},"to_z":{"type":"number"},"radius_m":{"type":"number"},"query":{"type":"string"},"mode":{"type":"string","enum":["straight","curve"]},"via":{"type":"array","items":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}}}},"max_steps":{"type":"integer"},"dry_run":{"type":"boolean"}},"required":["from_x","from_y","from_z","to_x","to_y","to_z"]}},
	{"name":"build_many","description":"Batch build in one call: items[] where each item has the same fields as build (query,x,y,z,yaw,grid,flat_z,dry_run). Runs sequentially through the same hologram pipeline; returns per-item results plus built/failed counts.","inputSchema":{"type":"object","properties":{"items":{"type":"array","items":{"type":"object","properties":{"query":{"type":"string"},"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"},"yaw":{"type":"number"},"grid":{"type":"number"},"flat_z":{"type":"number"},"dry_run":{"type":"boolean"}},"required":["query","x","y","z"]}}},"required":["items"]}},
)json";
	static const TCHAR* ToolsJsonB = LR"json(
	{"name":"wire","description":"Run a power line like a player: wire hologram snaps between the power connector near x1,y1,z1 and the one near x2,y2,z2 (machine<->pole or pole<->pole), then verifies both ends share one power circuit. Args: x1,y1,z1,x2,y2,z2 (meters), r1,r2 search radius m.","inputSchema":{"type":"object","properties":{"x1":{"type":"number"},"y1":{"type":"number"},"z1":{"type":"number"},"x2":{"type":"number"},"y2":{"type":"number"},"z2":{"type":"number"},"r1":{"type":"number"},"r2":{"type":"number"}},"required":["x1","y1","z1","x2","y2","z2"]}},
	{"name":"wire_chain","description":"Auto power line between two connectors: spawns vanilla power poles every spacing_m (default 25) along the straight line and wires pole<->pole with native Connect(); reuses existing connectors on the way. Args: x1,y1,z1,x2,y2,z2 (meters), r1,r2 search radius m, spacing_m.","inputSchema":{"type":"object","properties":{"x1":{"type":"number"},"y1":{"type":"number"},"z1":{"type":"number"},"x2":{"type":"number"},"y2":{"type":"number"},"z2":{"type":"number"},"r1":{"type":"number"},"r2":{"type":"number"},"spacing_m":{"type":"number"}},"required":["x1","y1","z1","x2","y2","z2"]}},
	{"name":"get_machine_status","description":"Factories near point: class, location, current recipe products, connections (in/out, connected, item on output). Args: near_x,near_y,near_z,radius_m (default 50), class substring filter, limit (default 15).","inputSchema":{"type":"object","properties":{"near_x":{"type":"number"},"near_y":{"type":"number"},"near_z":{"type":"number"},"radius_m":{"type":"number"},"class":{"type":"string"},"limit":{"type":"integer"}},"required":["near_x","near_y","near_z"]}},
	{"name":"power_check","description":"Power diagnostics near point: generators (canStart, capacity MW) and consumers actual vs target consumption MW (0 actual = unpowered or idle). Args: near_x,near_y,radius_m.","inputSchema":{"type":"object","properties":{"near_x":{"type":"number"},"near_y":{"type":"number"},"radius_m":{"type":"number"}},"required":["near_x","near_y"]}},
	{"name":"dismantle","description":"Dismantle nearest buildable to x,y,z within radius_m (optional name substring filter). Args: x,y,z,radius_m,name,apply (default true; false = preview target only),force (hard-destroy if the game event leaves the actor alive).","inputSchema":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"},"radius_m":{"type":"number"},"name":{"type":"string"},"apply":{"type":"boolean"},"force":{"type":"boolean"}},"required":["x","y","z"]}}
])json";
	static const TCHAR* ToolsJsonRailroad = LR"json(
	,{"name":"list_trains","description":"List all trains on the railroad network: train name, self-driving status, vehicles, current stop, and configured timetable stops with rules and wait durations. Args: limit (default 50).","inputSchema":{"type":"object","properties":{"limit":{"type":"integer"}}}},
	{"name":"set_train_timetable","description":"Configure timetable and self-driving status of a train. Target train by train_name or near locomotive coords. Stops: array of { station_name, near_x/y/z, rule ('once'|'full'), duration (seconds) }. Toggle self_driving (bool).","inputSchema":{"type":"object","properties":{"train_name":{"type":"string"},"near_x":{"type":"number"},"near_y":{"type":"number"},"near_z":{"type":"number"},"radius_m":{"type":"number"},"self_driving":{"type":"boolean"},"stops":{"type":"array","items":{"type":"object","properties":{"station_name":{"type":"string"},"near_x":{"type":"number"},"near_y":{"type":"number"},"near_z":{"type":"number"},"rule":{"type":"string","enum":["once","full"]},"duration":{"type":"number"}}}}}}},
	{"name":"set_train_self_driving","description":"Enable or disable self-driving for a specific train by name. Args: train_name (string), enabled (bool, default true).","inputSchema":{"type":"object","properties":{"train_name":{"type":"string"},"enabled":{"type":"boolean"}},"required":["train_name"]}}
)json";
	FString BStr = FString(ToolsJsonB).TrimEnd();
	if (BStr.EndsWith(TEXT("]"))) {
		BStr.LeftChopInline(1);
	}
	return FString(ToolsJsonA) + FString(ToolsJsonA2) + BStr + FString(ToolsJsonRailroad) + TEXT("]");
}

FMcpToolResult FMcpTools::Call(const FString& ToolName, const FString& ParamsJson)
{
	const TSharedPtr<FJsonObject> Args = ParseArgs(ParamsJson);

	if (ToolName == TEXT("get_game_info"))
	{
		FString Result;
		if (!RunOnGameThread([&Result]()
			{
				UWorld* World = GetGameWorld();
				Result = World
					? FString::Printf(TEXT("{\"mapName\":\"%s\",\"worldTimeSeconds\":%.1f}"), *World->GetMapName(), World->GetTimeSeconds())
					: FString(TEXT("{\"error\":\"no active game world\"}"));
			}))
		{
			return {true, TEXT("{\"error\":\"game thread timeout\"}")};
		}
		return {false, Result};
	}
	if (ToolName == TEXT("get_player_state"))
	{
		return ToolGetPlayerState();
	}
	if (ToolName == TEXT("list_buildables"))
	{
		return ToolListBuildables(Args);
	}
	if (ToolName == TEXT("get_buildables_summary"))
	{
		return ToolBuildablesSummary();
	}
	if (ToolName == TEXT("find_buildables"))
	{
		return ToolFindBuildables(Args);
	}
	if (ToolName == TEXT("get_player_inventory"))
	{
		return ToolPlayerInventory();
	}
	if (ToolName == TEXT("list_storages"))
	{
		return ToolListStorages(Args);
	}
	if (ToolName == TEXT("resource_node"))
	{
		return ToolResourceNode(Args);
	}
	if (ToolName == TEXT("get_resource_nodes"))
	{
		return ToolResourceNodes(Args);
	}
	if (ToolName == TEXT("list_recipes"))
	{
		return ToolListRecipes(Args);
	}
	if (ToolName == TEXT("set_recipe"))
	{
		return ToolSetRecipe(Args);
	}
	if (ToolName == TEXT("get_ground_z"))
	{
		return ToolGroundZ(Args);
	}
	if (ToolName == TEXT("build_many"))
		return ToolBuildMany(Args);
	if (ToolName == TEXT("build_belt"))
	{
		return ToolBuildBelt(Args);
	}
	if (ToolName == TEXT("power_check"))
		return ToolPowerCheck(Args);
	if (ToolName == TEXT("wire"))
		return ToolWire(Args);
	if (ToolName == TEXT("wire_chain"))
		return ToolWireChain(Args);
	if (ToolName == TEXT("get_machine_status"))
	{
		return ToolMachineStatus(Args);
	}
	if (ToolName == TEXT("give_item"))
	{
		return ToolGiveItem(Args);
	}
	if (ToolName == TEXT("build"))
	{
		return ToolBuild(Args);
	}
	if (ToolName == TEXT("dismantle"))
	{
		return ToolDismantle(Args);
	}
	if (ToolName == TEXT("swap_glass"))
	{
		return ToolSwapGlass(Args);
	}
	if (ToolName == TEXT("go_to"))
	{
		return ToolTeleportPlayer(Args, true);
	}
	if (ToolName == TEXT("teleport_player"))
	{
		return ToolTeleportPlayer(Args);
	}
	if (ToolName == TEXT("lightweight_convert"))
	{
		return ToolLightweightConvert(Args);
	}
	if (ToolName == TEXT("lightweight_list"))
	{
		return ToolLightweightList(Args);
	}
	if (ToolName == TEXT("lightweight_remove"))
	{
		return ToolLightweightRemove(Args);
	}
	if (ToolName == TEXT("build_curved_glass"))
	{
		return ToolBuildCurvedGlass(Args);
	}
	if (ToolName == TEXT("build_floor_hole"))
	{
		return ToolBuildFloorHole(Args);
	}
	if (ToolName == TEXT("build_pipe"))
	{
		return ToolBuildPipe(Args);
	}
	if (ToolName == TEXT("build_lift"))
	{
		return ToolBuildLift(Args);
	}
	if (ToolName == TEXT("build_beam"))
	{
		return ToolBuildBeam(Args);
	}
	if (ToolName == TEXT("clear_plants"))
	{
		return ToolClearPlants(Args);
	}
	if (ToolName == TEXT("list_roads"))
	{
		return ToolListRoads(Args);
	}
	if (ToolName == TEXT("build_road"))
	{
		return ToolBuildRoad(Args);
	}
	if (ToolName == TEXT("list_players"))
	{
		return ToolListPlayers();
	}
	if (ToolName == TEXT("give_player"))
	{
		return ToolGivePlayer(Args);
	}
	if (ToolName == TEXT("get_power_shards"))
	{
		return ToolPowerShards();
	}
	if (ToolName == TEXT("set_clock"))
	{
		return ToolSetClock(Args);
	}
	if (ToolName == TEXT("construct_test"))
	{
		return ToolConstructTest(Args);
	}
	if (ToolName == TEXT("spawn_buildable"))
	{
		return ToolSpawnBuildable(Args);
	}
	if (ToolName == TEXT("move_buildable"))
	{
		return ToolMoveBuildable(Args);
	}
	if (ToolName == TEXT("set_phase"))
	{
		return ToolSetPhase(Args);
	}
	if (ToolName == TEXT("list_trains"))
	{
		return ToolListTrains(Args);
	}
	if (ToolName == TEXT("set_train_timetable"))
	{
		return ToolSetTrainTimetable(Args);
	}
	if (ToolName == TEXT("set_train_self_driving"))
	{
		return ToolSetTrainSelfDriving(Args);
	}

	FMcpToolResult Unknown;
	Unknown.bIsError = true;
	Unknown.Text = FString::Printf(TEXT("{\"error\":\"unknown tool: %s\"}"), *ToolName);
	return Unknown;
}
