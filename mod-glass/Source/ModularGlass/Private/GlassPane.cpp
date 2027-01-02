#include "GlassPane.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "FGFactoryColoringTypes.h"
#include "MeshDescription.h"
#include "Net/UnrealNetwork.h"
#include "PhysicsEngine/BodySetup.h"
#include "StaticMeshAttributes.h"
#include "UObject/ConstructorHelpers.h"

namespace
{
	// Panes meet edge to edge, so two edges side by side look like one frame.
	constexpr float FrameWide = 12, FrameDeep = 24, BarWide = 10, BarDeep = 16, PaneDeep = 6, UprightEvery = 200, RailEvery = 400, FrameEvery = 800;

	/** Panes of the same size share one mesh, so a big glass building stays light. */
	TMap<FVector, TWeakObjectPtr<UStaticMesh>> Shared;

	/** Boxes that follow the pane. S runs along it, D is out of it and Z is up. */
	struct FPaneMesh
	{
		FMeshDescription Mesh;
		FStaticMeshAttributes Attributes{Mesh};
		const float Radius;

		explicit FPaneMesh(float InRadius) : Radius(InRadius) { Attributes.Register(); }

		FVector3f Out(float S) const
		{
			return Radius > 0 ? FVector3f(FMath::Cos(S / Radius), FMath::Sin(S / Radius), 0) : FVector3f::ForwardVector;
		}
		FVector3f Point(float S, float D, float Z) const
		{
			return Radius > 0 ? Out(S) * (Radius + D) + FVector3f(-Radius, 0, Z) : FVector3f(D, S, Z);
		}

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
			if (FVector3f::DotProduct(FVector3f::CrossProduct(P[2] - P[0], P[1] - P[0]), N[0]) < 0) Algo::Reverse(Corners);
			Mesh.CreatePolygon(Group, Corners);
		}

		void Box(FPolygonGroupID Group, float S0, float S1, float Z0, float Z1, float Deep)
		{
			// Steps of at most half a metre and two degrees look round from close by.
			const float Span = S1 - S0, D = Deep / 2, M = 400;
			const int32 Steps = Radius > 0 ? FMath::Clamp(FMath::CeilToInt32(FMath::Max(Span / 50, FMath::RadiansToDegrees(Span / Radius) / 2)), 1, 400) : 1;
			const FVector3f Up = FVector3f::UpVector;
			for (int32 i = 0; i < Steps; ++i)
			{
				const float A = S0 + Span * i / Steps, B = S0 + Span * (i + 1) / Steps;
				const FVector2f UV[4] = {{A / M, -Z0 / M}, {B / M, -Z0 / M}, {B / M, -Z1 / M}, {A / M, -Z1 / M}}, Flat[4] = {{A / M, 0}, {B / M, 0}, {B / M, Deep / M}, {A / M, Deep / M}};
				for (const float Side : {-1.f, 1.f})
				{
					const float Z = Side > 0 ? Z1 : Z0;
					Quad(Group, {Point(A, D * Side, Z0), Point(B, D * Side, Z0), Point(B, D * Side, Z1), Point(A, D * Side, Z1)}, {Out(A) * Side, Out(B) * Side, Out(B) * Side, Out(A) * Side}, UV);
					Quad(Group, {Point(A, -D, Z), Point(B, -D, Z), Point(B, D, Z), Point(A, D, Z)}, {Up * Side, Up * Side, Up * Side, Up * Side}, Flat);
				}
			}
			for (const float Side : {-1.f, 1.f})
			{
				const float S = Side > 0 ? S1 : S0;
				const FVector3f N = FVector3f::CrossProduct(Up, Out(S)) * Side;
				Quad(Group, {Point(S, -D, Z0), Point(S, D, Z0), Point(S, D, Z1), Point(S, -D, Z1)}, {N, N, N, N}, {{0, -Z0 / M}, {Deep / M, -Z0 / M}, {Deep / M, -Z1 / M}, {0, -Z1 / M}});
			}
		}
	};
}

AGlassPane::AGlassPane()
{
	Wall = CreateDefaultSubobject<UStaticMeshComponent>(TEXT("MainMesh"));
	Wall->SetMobility(EComponentMobility::Movable);
	Wall->SetCollisionProfileName(TEXT("BuildingMesh"));
	if (RootComponent) Wall->SetupAttachment(RootComponent);
	else RootComponent = Wall;
	static ConstructorHelpers::FObjectFinder<UMaterialInterface> Glass(TEXT("/ModularGlass/M_Glass.M_Glass")), Frame(TEXT("/ModularGlass/M_Frame.M_Frame"));
	GlassMaterial = Glass.Object;
	FrameMaterial = Frame.Object;
	mAllowColoring = true;
	mAllowPatterning = false;
	mShouldApplyCustomizationData = true;
	mSkipBuildEffect = true;
}

ABuild_GlassCurved::ABuild_GlassCurved()
{
	Radius = 1600;
	Length = 1600 * UE_PI / 6;
}

void AGlassPane::GetLifetimeReplicatedProps(TArray<FLifetimeProperty>& OutLifetimeProps) const
{
	Super::GetLifetimeReplicatedProps(OutLifetimeProps);
	DOREPLIFETIME(AGlassPane, Length);
	DOREPLIFETIME(AGlassPane, Height);
	DOREPLIFETIME(AGlassPane, Radius);
}

void AGlassPane::BeginPlay()
{
	// A new pane that nobody gave a color starts with a black frame and smoke glass.
	if (HasAuthority() && !mCustomizationData.SwatchDesc)
	{
		const auto Custom = LoadClass<UFGFactoryCustomizationDescriptor_Swatch>(nullptr, TEXT("/Game/FactoryGame/Buildable/-Shared/Customization/Swatches/SwatchDesc_Custom.SwatchDesc_Custom_C"));
		if (Custom)
		{
			mCustomizationData.SwatchDesc = Custom;
			mCustomizationData.OverrideColorData.PrimaryColor = FLinearColor::FromSRGBColor(FColor(38, 40, 43));
			mCustomizationData.OverrideColorData.SecondaryColor = FLinearColor::FromSRGBColor(FColor(70, 80, 90));
		}
	}
	// Before the base class, which paints the meshes.
	Rebuild();
	Super::BeginPlay();
}

void AGlassPane::OnRep_Shape()
{
	Rebuild();
}

void AGlassPane::Rebuild()
{
	Length = FMath::Clamp(Length, 100.f, 10000.f);
	Height = FMath::Clamp(Height, 100.f, 5000.f);
	if (Radius > 0) Radius = FMath::Clamp(Radius, FMath::Max(200.f, Length / UE_PI), 50000.f);

	const FVector Size(FMath::RoundToInt32(Length), FMath::RoundToInt32(Height), FMath::RoundToInt32(Radius));
	if (const TWeakObjectPtr<UStaticMesh>* Known = Shared.Find(Size); Known && Known->IsValid())
	{
		Wall->SetStaticMesh(Known->Get());
		return;
	}
	FPaneMesh Parts(Radius);
	UStaticMesh* Mesh = NewObject<UStaticMesh>(GetTransientPackage());
	const auto Slot = [&](const TCHAR* Name, UMaterialInterface* Material)
	{
		FStaticMaterial& Entry = Mesh->GetStaticMaterials().Emplace_GetRef(Material ? Material : UMaterial::GetDefaultMaterial(MD_Surface), FName(Name));
		Entry.ImportedMaterialSlotName = Name;
		Entry.UVChannelData = FMeshUVChannelInfo(1.f);
		const FPolygonGroupID Group = Parts.Mesh.CreatePolygonGroup();
		Parts.Attributes.GetPolygonGroupMaterialSlotNames()[Group] = Name;
		return Group;
	};
	const FPolygonGroupID Glass = Slot(TEXT("Glass"), GlassMaterial), Frame = Slot(TEXT("Frame"), FrameMaterial);
	const float End = Length / 2, Middle = Height / 2;
	Parts.Box(Glass, -End + FrameWide, End - FrameWide, FrameWide, Height - FrameWide, PaneDeep);
	Parts.Box(Frame, -End, End, 0, FrameWide, FrameDeep);
	Parts.Box(Frame, -End, End, Height - FrameWide, Height, FrameDeep);
	Parts.Box(Frame, -End, -End + FrameWide, FrameWide, Height - FrameWide, FrameDeep);
	Parts.Box(Frame, End - FrameWide, End, FrameWide, Height - FrameWide, FrameDeep);
	// The Grid design: an upright every 2 m and a rail every 4 m. Long panes get a full frame every 8 m, so
	// they look the same as short ones side by side.
	for (float Z = RailEvery; Z < Height - RailEvery / 4; Z += RailEvery)
	{
		Parts.Box(Frame, -End + FrameWide, End - FrameWide, Z - BarWide / 2, Z + BarWide / 2, BarDeep);
	}
	const int32 Frames = FMath::Max(1, FMath::RoundToInt32(Length / FrameEvery)), Each = FMath::Max(1, FMath::RoundToInt32(Length / Frames / UprightEvery));
	for (int32 i = 1; i < Frames * Each; ++i)
	{
		const float S = -End + Length * i / (Frames * Each);
		const bool bFrame = i % Each == 0;
		const float Half = bFrame ? FrameWide : BarWide / 2;
		// A hair deeper than the rail, and not quite as deep as the frame, so nothing flickers where they cross.
		Parts.Box(Frame, S - Half, S + Half, FrameWide, Height - FrameWide, bFrame ? FrameDeep - 1 : BarDeep + 1);
	}

	UStaticMesh::FBuildMeshDescriptionsParams Params;
	Params.bFastBuild = true;
	Params.bMarkPackageDirty = false;
	Params.bBuildSimpleCollision = false;
	Params.bCommitMeshDescription = false;
	Mesh->NeverStream = true;
	Mesh->BuildFromMeshDescriptions({&Parts.Mesh}, Params);

	// Solid boxes along the pane, so nobody walks through the glass.
	Mesh->CreateBodySetup();
	UBodySetup* Body = Mesh->GetBodySetup();
	Body->CollisionTraceFlag = CTF_UseSimpleAsComplex;
	const int32 Boxes = Radius > 0 ? FMath::Clamp(FMath::CeilToInt32(FMath::Max(Length / 200, FMath::RadiansToDegrees(Length / Radius) / 10)), 1, 400) : 1;
	const float Step = Length / Boxes;
	for (int32 i = 0; i < Boxes; ++i)
	{
		const float S = -End + Step * (i + .5f), Turn = Radius > 0 ? S / Radius : 0;
		const float Wide = Radius > 0 ? 2 * (Radius + FrameDeep / 2) * FMath::Tan(Step / Radius / 2) : Step;
		const float Inward = Radius > 0 ? Radius * (1 - FMath::Cos(Step / Radius / 2)) : 0;
		FKBoxElem Box(FrameDeep, Wide, Height);
		Box.Center = FVector(Parts.Point(S, -Inward, Middle));
		Box.Rotation = FRotator(0, FMath::RadiansToDegrees(Turn), 0);
		Body->AggGeom.BoxElems.Add(Box);
	}
	Body->InvalidatePhysicsData();
	Body->CreatePhysicsMeshes();
	Shared.Add(Size, Mesh);
	Wall->SetStaticMesh(Mesh);
	Wall->RecreatePhysicsState();
}
