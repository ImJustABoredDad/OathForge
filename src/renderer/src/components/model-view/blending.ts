import { AddEquation, CustomBlending, OneFactor, SrcAlphaFactor, ZeroFactor, type Material } from 'three'

/**
 * Additive blending that adds color but leaves the canvas alpha alone. The view's canvas is
 * transparent (the panel background shows through); three's AdditiveBlending also adds to
 * alpha, so black parts of a glow texture made the canvas opaque there and showed as black
 * squares. With the canvas's premultiplied alpha, color added at alpha 0 lights up the
 * background exactly like additive blending would.
 */
export function makeAdditive(material: Material): void {
  material.blending = CustomBlending
  material.blendEquation = AddEquation
  material.blendSrc = SrcAlphaFactor
  material.blendDst = OneFactor
  material.blendEquationAlpha = AddEquation
  material.blendSrcAlpha = ZeroFactor
  material.blendDstAlpha = OneFactor
  material.transparent = true
  material.depthWrite = false
}
