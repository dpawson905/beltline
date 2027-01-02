"""Makes the two materials of the glass set. Run once in the Unreal editor.

The game hands every painted building its colors as numbers: 0 to 2 are the first
color and 3 to 5 the second. The frame reads the first and the glass the second.
"""
import unreal

edit = unreal.MaterialEditingLibrary
tools = unreal.AssetToolsHelpers.get_asset_tools()


def material(name, first, color, rough, metal, see_through):
    path = "/ModularGlass/" + name
    if unreal.EditorAssetLibrary.does_asset_exist(path):
        raise RuntimeError(path + " exists already")
    m = tools.create_asset(name, "/ModularGlass", unreal.Material, unreal.MaterialFactoryNew())
    paint = edit.create_material_expression(m, unreal.MaterialExpressionVectorParameter, -400, 0)
    paint.set_editor_property("parameter_name", "Paint")
    paint.set_editor_property("default_value", color)
    paint.set_editor_property("use_custom_primitive_data", True)
    paint.set_editor_property("primitive_data_index", first)
    edit.connect_material_property(paint, "", unreal.MaterialProperty.MP_BASE_COLOR)

    def number(value, y, to):
        n = edit.create_material_expression(m, unreal.MaterialExpressionConstant, -400, y)
        n.set_editor_property("r", value)
        edit.connect_material_property(n, "", to)

    number(rough, 200, unreal.MaterialProperty.MP_ROUGHNESS)
    number(metal, 300, unreal.MaterialProperty.MP_METALLIC)
    if see_through:
        m.set_editor_property("blend_mode", unreal.BlendMode.BLEND_TRANSLUCENT)
        m.set_editor_property("translucency_lighting_mode", unreal.TranslucencyLightingMode.TLM_SURFACE)
        number(0.45, 400, unreal.MaterialProperty.MP_OPACITY)
    edit.recompile_material(m)
    unreal.EditorAssetLibrary.save_loaded_asset(m)


material("M_Frame", 0, unreal.LinearColor(0.02, 0.021, 0.024, 1), 0.45, 0.6, False)
material("M_Glass", 3, unreal.LinearColor(0.061, 0.08, 0.102, 1), 0.08, 0.0, True)
