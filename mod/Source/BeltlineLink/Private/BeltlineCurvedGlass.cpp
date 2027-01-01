#include "BeltlineCurvedGlass.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "MeshDescription.h"
#include "Net/UnrealNetwork.h"
#include "PhysicsEngine/BodySetup.h"
#include "StaticMeshAttributes.h"

namespace
{
	constexpr float GlassThick = 6, FrameThick = 20, FrameTall = 12;

	/** Adds curved bars to a mesh. Each has an inner, outer, top and bottom face and two ends. */
	struct FArcMesh
	{
		FMeshDescription Mesh;
		FStaticMeshAttributes Attributes{Mesh};
		float Radius, Half;
		int32 Steps;

		FArcMesh(float InRadius, float InAngle, int32 InSteps) : Radius(InRadius), Half(FMath::DegreesToRadians(InAngle) / 2), Steps(InSteps)
		{
			Attributes.Register();
		}

		float At(int32 Step) const { return -Half + 2 * Half * Step / Steps; }
		static FVector3f Out(float A) { return FVector3f(FMath::Cos(A), FMath::Sin(A), 0); }
		FVector3f Point(float A, float R, float Z) const { return Out(A) * R + FVector3f(-Radius, 0, Z); }

		void Quad(FPolygonGroupID Group, const FVector3f (&P)[4], const FVector3f (&N)[4], const FVector2f (&UV)[4])
		{
			TArray<FVertexInstanceID> Corners;
			for (int32 i = 0; i < 4; ++i)
			{
				const FVertexID V = Mesh.CreateVertex();
				Attributes.GetVertexPositions()[V] = P[i];
				const FVertexInstanceID I = Mesh.CreateVertexInstance(V);
				Attributes.GetVertexInstanceNormals()[I] = N[i];
				Attributes.GetVertexInstanceTangents()[I] = FVector3f::CrossProduct(FVector3f::UpVector, N[i]).GetSafeNormal(UE_SMALL_NUMBER, FVector3f::ForwardVector);
				Attributes.GetVertexInstanceBinormalSigns()[I] = 1;
				Attributes.GetVertexInstanceColors()[I] = FVector4f(1, 1, 1, 1);
				Attributes.GetVertexInstanceUVs().Set(I, 0, UV[i]);
				Corners.Add(I);
			}
			// Unreal shows the side from which the corners run clockwise, whichever way they were listed.
			const FVector3f Face = FVector3f::CrossProduct(P[2] - P[0], P[1] - P[0]);
			if (FVector3f::DotProduct(Face, N[0]) < 0)
			{
				Algo::Reverse(Corners);
			}
			Mesh.CreatePolygon(Group, Corners);
		}

		void Bar(FPolygonGroupID Group, float Low, float High, float Thick)
		{
			const float R0 = Radius - Thick / 2, R1 = Radius + Thick / 2;
			const FVector3f Up = FVector3f::UpVector;
			for (int32 i = 0; i < Steps; ++i)
			{
				const float A = At(i), B = At(i + 1), U = A * Radius / 400, V = B * Radius / 400, L = Low / 400, H = High / 400, T = Thick / 400;
				Quad(Group, {Point(A, R1, Low), Point(B, R1, Low), Point(B, R1, High), Point(A, R1, High)}, {Out(A), Out(B), Out(B), Out(A)}, {{U, -L}, {V, -L}, {V, -H}, {U, -H}});
				Quad(Group, {Point(A, R0, Low), Point(B, R0, Low), Point(B, R0, High), Point(A, R0, High)}, {-Out(A), -Out(B), -Out(B), -Out(A)}, {{U, -L}, {V, -L}, {V, -H}, {U, -H}});
				Quad(Group, {Point(A, R0, High), Point(B, R0, High), Point(B, R1, High), Point(A, R1, High)}, {Up, Up, Up, Up}, {{U, 0}, {V, 0}, {V, T}, {U, T}});
				Quad(Group, {Point(A, R0, Low), Point(B, R0, Low), Point(B, R1, Low), Point(A, R1, Low)}, {-Up, -Up, -Up, -Up}, {{U, 0}, {V, 0}, {V, T}, {U, T}});
			}
			for (const float End : {-Half, Half})
			{
				const FVector3f Side = FVector3f(-FMath::Sin(End), FMath::Cos(End), 0) * FMath::Sign(End);
				Quad(Group, {Point(End, R0, Low), Point(End, R1, Low), Point(End, R1, High), Point(End, R0, High)}, {Side, Side, Side, Side}, {{0, 0}, {Thick / 400, 0}, {Thick / 400, (High - Low) / 400}, {0, (High - Low) / 400}});
			}
		}
	};
}

ABeltlineCurvedGlass::ABeltlineCurvedGlass()
{
	Wall = CreateDefaultSubobject<UStaticMeshComponent>(TEXT("MainMesh"));
	Wall->SetMobility(EComponentMobility::Movable);
	Wall->SetCollisionProfileName(TEXT("BuildingMesh"));
	if (RootComponent)
	{
		Wall->SetupAttachment(RootComponent);
	}
	else
	{
		RootComponent = Wall;
	}
	mDisplayName = FText::FromString(TEXT("Curved Glass Wall"));
	mDescription = FText::FromString(TEXT("A glass wall that follows any curve. Built from Beltline."));
	mSkipBuildEffect = true;
	GlassMaterial = TEXT("/Game/FactoryGame/Buildable/Building/-Shared/Material/MI_Glass_01.MI_Glass_01");
	FrameMaterial = TEXT("/Game/FactoryGame/Buildable/Building/Pillars/Material/MI_Pillar_Middle_metal_01.MI_Pillar_Middle_metal_01");
}

void ABeltlineCurvedGlass::GetLifetimeReplicatedProps(TArray<FLifetimeProperty>& OutLifetimeProps) const
{
	Super::GetLifetimeReplicatedProps(OutLifetimeProps);
	DOREPLIFETIME(ABeltlineCurvedGlass, Radius);
	DOREPLIFETIME(ABeltlineCurvedGlass, Angle);
	DOREPLIFETIME(ABeltlineCurvedGlass, Height);
	DOREPLIFETIME(ABeltlineCurvedGlass, GlassMaterial);
	DOREPLIFETIME(ABeltlineCurvedGlass, FrameMaterial);
}

void ABeltlineCurvedGlass::BeginPlay()
{
	// Before the base class, which looks at the meshes.
	Rebuild();
	Super::BeginPlay();
}

void ABeltlineCurvedGlass::OnRep_Shape()
{
	Rebuild();
}

void ABeltlineCurvedGlass::Rebuild()
{
	Radius = FMath::Clamp(Radius, 100.f, 50000.f);
	Angle = FMath::Clamp(Angle, 1.f, 180.f);
	Height = FMath::Clamp(Height, 50.f, 5000.f);
	const float Length = FMath::DegreesToRadians(Angle) * Radius;
	// Steps of at most half a metre and two degrees look round from close by.
	FArcMesh Arc(Radius, Angle, FMath::Clamp(FMath::CeilToInt32(FMath::Max(Length / 50, Angle / 2)), 2, 800));

	UStaticMesh* Mesh = NewObject<UStaticMesh>(this);
	UMaterialInterface* Fallback = UMaterial::GetDefaultMaterial(MD_Surface);
	const auto Slot = [&](const TCHAR* Name, const FString& Path)
	{
		UMaterialInterface* Material = LoadObject<UMaterialInterface>(nullptr, *Path);
		FStaticMaterial& Entry = Mesh->GetStaticMaterials().Emplace_GetRef(Material ? Material : Fallback, FName(Name));
		Entry.ImportedMaterialSlotName = Name;
		Entry.UVChannelData = FMeshUVChannelInfo(1.f);
		const FPolygonGroupID Group = Arc.Mesh.CreatePolygonGroup();
		Arc.Attributes.GetPolygonGroupMaterialSlotNames()[Group] = Name;
		return Group;
	};
	const FPolygonGroupID Glass = Slot(TEXT("Glass"), GlassMaterial), Frame = Slot(TEXT("Frame"), FrameMaterial);
	Arc.Bar(Glass, FrameTall, Height - FrameTall, GlassThick);
	Arc.Bar(Frame, 0, FrameTall, FrameThick);
	Arc.Bar(Frame, Height - FrameTall, Height, FrameThick);

	UStaticMesh::FBuildMeshDescriptionsParams Params;
	Params.bFastBuild = true;
	Params.bMarkPackageDirty = false;
	Params.bBuildSimpleCollision = false;
	Params.bCommitMeshDescription = false;
	Mesh->NeverStream = true;
	Mesh->BuildFromMeshDescriptions({&Arc.Mesh}, Params);

	// Solid boxes along the curve, so nobody walks through the glass.
	Mesh->CreateBodySetup();
	UBodySetup* Body = Mesh->GetBodySetup();
	Body->CollisionTraceFlag = CTF_UseSimpleAsComplex;
	const int32 Boxes = FMath::Clamp(FMath::CeilToInt32(FMath::Max(Length / 200, Angle / 10)), 1, 400);
	const float Step = FMath::DegreesToRadians(Angle) / Boxes;
	for (int32 i = 0; i < Boxes; ++i)
	{
		const float A = -FMath::DegreesToRadians(Angle) / 2 + Step * (i + .5f), Middle = Radius * FMath::Cos(Step / 2);
		FKBoxElem Box(FrameThick, 2 * (Radius + FrameThick / 2) * FMath::Tan(Step / 2), Height);
		Box.Center = FVector(Middle * FMath::Cos(A) - Radius, Middle * FMath::Sin(A), Height / 2);
		Box.Rotation = FRotator(0, FMath::RadiansToDegrees(A), 0);
		Body->AggGeom.BoxElems.Add(Box);
	}
	Body->InvalidatePhysicsData();
	Body->CreatePhysicsMeshes();
	Wall->SetStaticMesh(Mesh);
	Wall->RecreatePhysicsState();
}
