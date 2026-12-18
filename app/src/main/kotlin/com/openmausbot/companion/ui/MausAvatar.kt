package com.openmausbot.companion.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.MutableLongState
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.MotionDurationScale
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.luminance
import androidx.lifecycle.repeatOnLifecycle
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.openmausbot.companion.R
import kotlin.math.PI
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest

/**
 * A bot, at whatever size the row needs — and alive, exactly the way it is on the
 * desktop. The port of `MausAvatar` in `ios/App/MausAvatar.swift`: [MausFaceEngine]
 * picks and morphs the expressions of the [state], this draws them — body, eyes,
 * mouth, and the comet rings the working states wear.
 *
 * The frame clock is read inside the canvas, not in composition, so a tick
 * repaints the mascot without recomposing the row it sits in.
 */
@Composable
internal fun MausAvatar(
    color: String,
    /** Which catalog body to draw; null and unknown ids fall back to the cursor. */
    bodyId: String? = MausSilhouette.defaultBody,
    material: String? = null,
    bodyColor: String? = null,
    faceColor: String? = null,
    size: Dp = 52.dp,
    state: MausState = MausState.IDLE,
    /** Off draws the state's resting face, still. For lists of many. */
    animated: Boolean = true,
    modifier: Modifier = Modifier,
) {
    val engine = remember { MausFaceEngine() }
    val geometry = remember { MausFaceGeometry() }
    val clock = remember { MausFrameClock() }
    val resolvedBodyId = bodyId ?: MausSilhouette.defaultBody
    val effectiveMaterial = material?.trim()?.lowercase()?.takeIf { it.isNotEmpty() && it != "flat" }
    // On PC, only `obj-*` bodies use the 2D/3D object renderer (`Wn = #151515` default ink);
    // `star` and `shield` belong to the classic silhouette catalog (white default ink).
    val isObjectBody = resolvedBodyId.startsWith("obj-")
    val isSteelCursor = resolvedBodyId == MausSilhouette.defaultBody &&
        color.equals("chrome", ignoreCase = true) &&
        bodyColor == null &&
        faceColor == null &&
        effectiveMaterial == null
    val resolvedBaseArgb = remember(color, bodyColor, isObjectBody) {
        MausPalette.parseHexOrNull(bodyColor)
            ?: MausPalette.argb(color).let { if (isObjectBody) MausPalette.boostSaturation(it) else it }
    }
    val facePaintColor = remember(faceColor, color, resolvedBodyId, bodyColor, isObjectBody, resolvedBaseArgb) {
        when (faceColor?.trim()?.lowercase()) {
            "white" -> Color.White
            "black" -> Color(0xFF151515)
            else -> MausPalette.parseHexOrNull(faceColor)?.let(::Color)
                ?: when {
                    isObjectBody -> Color(0xFF151515)
                    color.equals("chrome", ignoreCase = true) && bodyColor == null -> Color(0xFF1E2833)
                    else -> Color.White
                }
        }
    }
    val body = remember(color, resolvedBodyId, effectiveMaterial, bodyColor, isObjectBody, resolvedBaseArgb) {
        val bounds = MausSilhouette.faceBoxBounds(resolvedBodyId)
        val base = resolvedBaseArgb
        val w = (bounds.right - bounds.left).coerceAtLeast(1f)
        val h = (bounds.bottom - bounds.top).coerceAtLeast(1f)
        when {
            effectiveMaterial == "metallic" -> {
                // PC WebGL metallic 3D inflated shading approximation: bright off-center
                // highlight, rich saturated midtone, and deeper 3D bottom-right shadow.
                Brush.radialGradient(
                    colorStops = arrayOf(
                        0f to Color(MausPalette.mix(base, 0xFFFFFFFF.toInt(), 0.70)),
                        0.24f to Color(MausPalette.mix(base, 0xFFFFFFFF.toInt(), 0.24)),
                        0.58f to Color(base),
                        0.86f to Color(MausPalette.mix(base, 0xFF000000.toInt(), 0.34)),
                        1f to Color(MausPalette.mix(base, 0xFF000000.toInt(), 0.56)),
                    ),
                    center = Offset(bounds.left + w * 0.36f, bounds.top + h * 0.28f),
                    radius = max(w, h) * 0.92f,
                )
            }
            effectiveMaterial == "matte" -> {
                Brush.radialGradient(
                    colorStops = arrayOf(
                        0f to Color(MausPalette.mix(base, 0xFFFFFFFF.toInt(), 0.22)),
                        0.55f to Color(base),
                        1f to Color(MausPalette.mix(base, 0xFF000000.toInt(), 0.28)),
                    ),
                    center = Offset(bounds.left + w * 0.38f, bounds.top + h * 0.30f),
                    radius = max(w, h) * 0.95f,
                )
            }
            effectiveMaterial == "fluffy" -> {
                Brush.radialGradient(
                    colorStops = arrayOf(
                        0f to Color(MausPalette.mix(base, 0xFFFFFFFF.toInt(), 0.28)),
                        0.58f to Color(base),
                        1f to Color(MausPalette.mix(base, 0xFF000000.toInt(), 0.22)),
                    ),
                    center = Offset(bounds.left + w * 0.40f, bounds.top + h * 0.32f),
                    radius = max(w, h) * 0.96f,
                )
            }
            isObjectBody -> {
                // PC 2D object body without a 3D material: clean flat solid fill (no glare).
                SolidColor(Color(base))
            }
            color.equals("chrome", ignoreCase = true) && bodyColor == null -> {
                Brush.radialGradient(
                    colorStops = arrayOf(
                        0f to Color.White,
                        0.20f to Color(0xFFF1F4F7),
                        0.55f to Color(0xFFAEB8C3),
                        1f to Color(0xFF66717E),
                    ),
                    center = Offset(bounds.left + w * 0.34f, bounds.top + h * 0.26f),
                    radius = max(w, h) * 0.90f,
                )
            }
            else -> {
                // Classic PC linear gradient for cursor, blob, circle, etc.
                Brush.linearGradient(
                    colorStops = arrayOf(
                        0f to Color(MausPalette.mix(base, 0xFFFFFFFF.toInt(), 0.55)),
                        0.55f to Color(base),
                        1f to Color(MausPalette.mix(base, 0xFF000000.toInt(), 0.42)),
                    ),
                    start = Offset(bounds.right, bounds.top),
                    end = Offset(bounds.left, bounds.bottom),
                )
            }
        }
    }
    val specular = remember(resolvedBodyId, effectiveMaterial) {
        if (effectiveMaterial != "metallic") {
            null
        } else {
            val bounds = MausSilhouette.faceBoxBounds(resolvedBodyId)
            val w = (bounds.right - bounds.left).coerceAtLeast(1f)
            val h = (bounds.bottom - bounds.top).coerceAtLeast(1f)
            Brush.radialGradient(
                colorStops = arrayOf(
                    0f to Color.White.copy(alpha = 0.78f),
                    0.34f to Color.White.copy(alpha = 0.30f),
                    0.74f to Color.White.copy(alpha = 0.04f),
                    1f to Color.Transparent,
                ),
                center = Offset(bounds.left + w * 0.32f, bounds.top + h * 0.24f),
                radius = max(w, h) * 0.42f,
            )
        }
    }
    val bounceLight = remember(resolvedBodyId, effectiveMaterial, resolvedBaseArgb) {
        if (effectiveMaterial != "metallic") {
            null
        } else {
            val bounds = MausSilhouette.faceBoxBounds(resolvedBodyId)
            val w = (bounds.right - bounds.left).coerceAtLeast(1f)
            val h = (bounds.bottom - bounds.top).coerceAtLeast(1f)
            Brush.radialGradient(
                colorStops = arrayOf(
                    0f to Color(MausPalette.mix(resolvedBaseArgb, 0xFFFFFFFF.toInt(), 0.45)).copy(alpha = 0.30f),
                    0.62f to Color.Transparent,
                ),
                center = Offset(bounds.left + w * 0.76f, bounds.top + h * 0.80f),
                radius = max(w, h) * 0.55f,
            )
        }
    }
    val rimShadowColor = remember(effectiveMaterial, resolvedBaseArgb) {
        when (effectiveMaterial) {
            "metallic" -> Color(MausPalette.mix(resolvedBaseArgb, 0xFF000000.toInt(), 0.65)).copy(alpha = 0.26f)
            "matte", "fluffy" -> Color(MausPalette.mix(resolvedBaseArgb, 0xFF000000.toInt(), 0.50)).copy(alpha = 0.14f)
            else -> null
        }
    }

    var moving by remember { mutableStateOf(false) }
    // A lazy list keeps rows composed past the edge of what it shows, and a face
    // nobody can see has no business asking for frames.
    var shown by remember { mutableStateOf(true) }

    val lifecycleOwner = androidx.lifecycle.compose.LocalLifecycleOwner.current
    LaunchedEffect(animated, lifecycleOwner) {
        // Android says "reduce motion" through the animator duration scale, which
        // is the same signal Compose's own animations honour. At zero the face
        // holds the still pose of whatever state it is in.
        val durationScale = coroutineContext[MotionDurationScale]
        lifecycleOwner.lifecycle.repeatOnLifecycle(androidx.lifecycle.Lifecycle.State.STARTED) {
            snapshotFlow { animated && shown && (durationScale?.scaleFactor ?: 1f) > 0f }
                .collectLatest { live ->
                    moving = live
                    if (!live) return@collectLatest
                    while (true) {
                        withFrameNanos(clock.onFrame)
                        delay(MausFrameClock.FRAME_INTERVAL_MILLIS)
                    }
                }
        }
    }

    Box(
        modifier = modifier
            .size(size)
            .onGloballyPositioned { shown = !it.boundsInWindow().isEmpty }
            .semantics { },
    ) {
        if (isSteelCursor) {
            // PC renders the default chrome cursor using the pre-rendered 3D steel WebP
            // (`cursor-256.webp`), which already includes its 3D sculpted eyes and smile.
            Image(
                painter = painterResource(R.drawable.maus_cursor_steel),
                contentDescription = null,
                contentScale = ContentScale.Fit,
                modifier = Modifier.size(size),
            )
        } else {
            Canvas(modifier = Modifier.size(size)) {
                val now = clock.nanos.longValue
                val live = moving
                engine.setState(state, now)
                if (live) engine.advance(now) else engine.rest()
                drawMaus(
                    engine = engine,
                    geometry = geometry,
                    body = body,
                    specular = specular,
                    bounceLight = bounceLight,
                    rimShadowColor = rimShadowColor,
                    drawBodyFill = true,
                    faceColor = facePaintColor,
                    bodyId = resolvedBodyId,
                    isObjectBody = isObjectBody,
                    live = live,
                    nowNanos = now,
                )
            }
        }
    }
}

/**
 * The person, not a bot — the roster header and the settings row. A letter
 * rather than a mascot, deliberately: the mascots mean "this is a bot", and
 * giving the human one too would blur the only distinction the roster makes.
 */
@Composable
fun ProfileAvatar(name: String, size: Dp = 34.dp, modifier: Modifier = Modifier) {
    Box(modifier = modifier.size(size), contentAlignment = Alignment.Center) {
        Canvas(Modifier.size(size)) {
            drawCircle(color = Color(MausPalette.argb("green")))
        }
        Text(
            text = name.trim().take(1).uppercase(),
            color = Color.White,
            fontSize = (size.value * 0.45f).sp,
            fontWeight = FontWeight.SemiBold,
        )
    }
}

/**
 * One avatar's clock: the loop hands it frame times, the canvas reads the one it
 * published.
 *
 * A class holding [onFrame] rather than a lambda written inside the loop, because a
 * lambda that captures a `var` cannot be a constant — the compiler builds a fresh
 * one on every turn of the loop, which is an allocation per frame per face on
 * screen, in a build with no shrinker behind it to notice. The frame state lives
 * here for the same reason: captured `var`s become a `Ref` object.
 *
 * The origin survives the loop stopping and starting, so a face that scrolled away
 * and came back continues its own timeline rather than jumping.
 *
 * Shared with [WorkingBubble], which wants exactly this: a 30fps tick published as
 * state the draw phase reads, with nothing allocated per frame.
 */
internal class MausFrameClock {
    /** Nanoseconds since this avatar's first animated frame; read in the draw phase. */
    val nanos: MutableLongState = mutableLongStateOf(0L)

    /** Built once, handed to `withFrameNanos` on every tick. */
    val onFrame: (Long) -> Unit = ::publish

    private var origin = NO_ORIGIN
    private var published = 0L

    private fun publish(now: Long) {
        if (origin == NO_ORIGIN) origin = now
        val elapsed = now - origin
        // A face is drawn at 30fps; a roster of them at 60 is twice the work for a
        // blink nobody can see.
        if (elapsed - published >= FRAME_INTERVAL_NANOS) {
            published = elapsed
            nanos.longValue = elapsed
        }
    }

    companion object {
        const val FRAME_INTERVAL_MILLIS = 34L
    }
}

/** The scratch one drawn mascot reuses: a list of them redraws on every scroll frame. */
private class MausFaceGeometry {
    val eyes: Array<Path> = arrayOf(Path(), Path())
    val mouth: Path = Path()
    val comet: Path = Path()
    val comets: MausCometField = MausCometField()
    val pose: MausBodyPose = MausBodyPose()

    /**
     * One brush per comet palette, over the unit segment (0,0)→(1,0); [drawComets]
     * aims it at the comet with a transform rather than building a new gradient.
     * They belong to the avatar rather than the process because a `ShaderBrush`
     * caches its shader per draw size, and two avatars are two sizes.
     */
    val cometBrushes: Array<Brush> by lazy(LazyThreadSafetyMode.NONE) {
        Array(MausComets.colors.size) { index ->
            val palette = MausComets.colors[index]
            Brush.linearGradient(
                colorStops = arrayOf(
                    0f to Color(palette[0]),
                    0.52f to Color(palette[1]),
                    1f to Color(palette[2]).copy(alpha = 0.35f),
                ),
                start = Offset.Zero,
                end = Offset(1f, 0f),
            )
        }
    }
}

/** One instance, shared: the mouth is the same 7.5-unit round stroke every frame. */
private val mouthStroke = Stroke(width = MausFaceData.MOUTH_STROKE, cap = StrokeCap.Round)

private fun DrawScope.drawMaus(
    engine: MausFaceEngine,
    geometry: MausFaceGeometry,
    body: Brush,
    specular: Brush?,
    bounceLight: Brush?,
    rimShadowColor: Color?,
    drawBodyFill: Boolean,
    faceColor: Color,
    bodyId: String?,
    isObjectBody: Boolean,
    live: Boolean,
    nowNanos: Long,
) {
    val box = MausFaceData.FACE_BOX + MausSilhouette.FACE_MARGIN * 2
    val fit = min(size.width, size.height) / box
    withTransform({
        translate((size.width - box * fit) / 2f, (size.height - box * fit) / 2f)
        scale(fit, fit, Offset.Zero)
        translate(MausSilhouette.FACE_MARGIN, MausSilhouette.FACE_MARGIN)
    }) {
        val centre = MausFaceData.FACE_BOX / 2f
        val elapsed = engine.elapsedMillis(nowNanos)
        val trail = MausComets.trails[engine.state]
        if (trail != null) {
            geometry.comets.update(trail, elapsed, centre, centre)
            drawComets(geometry, front = false)
        }

        val pose = geometry.pose
        if (live) engine.motion.poseAt(elapsed, pose)
        // The body in its own transform, so the rings are not under it. Comet
        // states sit back a little, so the rings clear them.
        withTransform({
            if (trail != null) scale(trail.bodyScale, trail.bodyScale, Offset(centre, centre))
            if (live) {
                translate(pose.dx, pose.dy)
                rotate(pose.rotationDegrees, Offset(centre, centre))
                scale(pose.scale, pose.scale, Offset(centre, centre))
                scale(pose.squashX, pose.squashY, Offset(centre, MausFaceData.FACE_BOX))
            }
        }) {
            drawBody(
                engine = engine,
                geometry = geometry,
                body = body,
                specular = specular,
                bounceLight = bounceLight,
                rimShadowColor = rimShadowColor,
                drawBodyFill = drawBodyFill,
                faceColor = faceColor,
                bodyId = bodyId,
                isObjectBody = isObjectBody,
                nowNanos = nowNanos,
            )
        }

        if (trail != null) drawComets(geometry, front = true)
    }
}

private fun DrawScope.drawBody(
    engine: MausFaceEngine,
    geometry: MausFaceGeometry,
    body: Brush,
    specular: Brush?,
    bounceLight: Brush?,
    rimShadowColor: Color?,
    drawBodyFill: Boolean,
    faceColor: Color,
    bodyId: String?,
    isObjectBody: Boolean,
    nowNanos: Long,
) {
    // Parsed and placed once per body, inside [MausSilhouette]; this is a lookup.
    val silhouette = MausSilhouette.inFaceBox(bodyId)
    val anchor = MausSilhouette.anchor(bodyId)
    if (drawBodyFill) {
        drawPath(silhouette, body)
        if (specular != null || bounceLight != null || rimShadowColor != null) {
            clipPath(silhouette) {
                if (bounceLight != null) drawPath(silhouette, bounceLight)
                if (specular != null) drawPath(silhouette, specular)
                if (rimShadowColor != null) {
                    drawPath(
                        path = silhouette,
                        color = rimShadowColor,
                        style = Stroke(width = 5f),
                    )
                }
            }
        }
    }

    // The face is painted on the body: clipped to it, anchored in it — where the
    // generator solved the anchor for this body. Shift resting gaze gently up-left
    // instead of the raw table's down-right bias so mascots look toward the top-left.
    clipPath(silhouette) {
        withTransform({
            translate(anchor.x, anchor.y)
            scale(anchor.scale, anchor.scale, Offset.Zero)
            translate(-MausFaceData.FACE_CENTRE_X - 18f, -MausFaceData.FACE_CENTRE_Y - 10f)
        }) {
            val left = engine.ring(0)
            val right = engine.ring(1)
            val blink = engine.blinkScale(nowNanos)
            drawEye(left, geometry.eyes[0], blink, faceColor)
            drawEye(right, geometry.eyes[1], blink, faceColor)
            drawMouth(left, right, engine.mouth(), geometry.mouth, faceColor, isObjectBody)
        }
    }
}

private fun DrawScope.drawEye(ring: FloatArray, path: Path, blink: Float, faceColor: Color) {
    val axis = centreY(ring)
    path.reset()
    var index = 0
    while (index < ring.size) {
        // blink squashes the eye towards its own centre line
        val y = axis + (ring[index + 1] - axis) * blink
        if (index == 0) path.moveTo(ring[0], y) else path.lineTo(ring[index], y)
        index += 2
    }
    path.close()
    drawPath(path, faceColor)
}

/**
 * The mouth hangs off the eyes: centred under the pair, tilted with them, pushed
 * clear of whichever eye is tallest.
 */
private fun DrawScope.drawMouth(
    left: FloatArray,
    right: FloatArray,
    mouth: FloatArray,
    path: Path,
    faceColor: Color,
    isObjectBody: Boolean,
) {
    val leftX = centreX(left)
    val leftY = centreY(left)
    val rightX = centreX(right)
    val rightY = centreY(right)
    val theta = atan2(rightY - leftY, rightX - leftX)
    val halfHeight = max(halfHeight(left), halfHeight(right))
    val drop = halfHeight + mouth[MausFaceData.MOUTH_GAP]
    val originX = (leftX + rightX) / 2f - sin(theta) * drop
    val originY = (leftY + rightY) / 2f + cos(theta) * drop
    val angle = theta + mouth[MausFaceData.MOUTH_SKEW] * DEGREES_TO_RADIANS
    val cosAngle = cos(angle)
    val sinAngle = sin(angle)
    val rawHalfWidth = mouth[MausFaceData.MOUTH_HALF_WIDTH]
    val rawCurve = mouth[MausFaceData.MOUTH_CURVE]
    // PC object bodies wear a friendlier curved smile in resting idle states.
    val halfWidth = if (isObjectBody && rawCurve in 0.5f..6f) rawHalfWidth * 0.92f else rawHalfWidth
    val curve = if (isObjectBody && rawCurve in 0.5f..6f) max(rawCurve, 10f) else rawCurve

    path.reset()
    path.moveTo(originX - halfWidth * cosAngle, originY - halfWidth * sinAngle)
    path.quadraticTo(
        originX - curve * sinAngle,
        originY + curve * cosAngle,
        originX + halfWidth * cosAngle,
        originY + halfWidth * sinAngle,
    )
    drawPath(path = path, color = faceColor, style = mouthStroke)
}

/**
 * A comet's colours run head to tail along it, and both ends move every frame. So
 * the piece is drawn in the gradient's own space — head at (0,0), tail at (1,0) —
 * and put back where it belongs with a transform. Same pixels as aiming a fresh
 * gradient at it, without a new brush, colour list and shader per piece per frame.
 */
private fun DrawScope.drawComets(geometry: MausFaceGeometry, front: Boolean) {
    val field = geometry.comets
    for (index in 0 until field.count) {
        val piece = field.piece(index)
        if (piece.front != front) continue
        val axisX = piece.gradientEndX - piece.gradientStartX
        val axisY = piece.gradientEndY - piece.gradientStartY
        val span = axisX * axisX + axisY * axisY
        if (span < 1e-6f) continue

        val path = geometry.comet
        path.reset()
        for (point in 0 until piece.points) {
            val offsetX = piece.outline[point * 2] - piece.gradientStartX
            val offsetY = piece.outline[point * 2 + 1] - piece.gradientStartY
            val along = (offsetX * axisX + offsetY * axisY) / span
            val across = (offsetY * axisX - offsetX * axisY) / span
            if (point == 0) path.moveTo(along, across) else path.lineTo(along, across)
        }
        path.close()

        val length = sqrt(span)
        withTransform({
            translate(piece.gradientStartX, piece.gradientStartY)
            rotate(atan2(axisY, axisX) * DEGREES_PER_RADIAN, Offset.Zero)
            scale(length, length, Offset.Zero)
        }) {
            drawPath(path, geometry.cometBrushes[piece.colorIndex])
        }
    }
}

private fun centreX(ring: FloatArray): Float {
    var total = 0f
    var index = 0
    while (index < ring.size) {
        total += ring[index]
        index += 2
    }
    return total / (ring.size / 2)
}

private fun centreY(ring: FloatArray): Float {
    var total = 0f
    var index = 1
    while (index < ring.size) {
        total += ring[index]
        index += 2
    }
    return total / (ring.size / 2)
}

private fun halfHeight(ring: FloatArray): Float {
    var low = Float.MAX_VALUE
    var high = -Float.MAX_VALUE
    var index = 1
    while (index < ring.size) {
        if (ring[index] < low) low = ring[index]
        if (ring[index] > high) high = ring[index]
        index += 2
    }
    return (high - low) / 2f
}

private val DEGREES_TO_RADIANS = (PI / 180).toFloat()
private val DEGREES_PER_RADIAN = (180 / PI).toFloat()
private const val FRAME_INTERVAL_NANOS = 1_000_000_000L / 30
private const val NO_ORIGIN = Long.MIN_VALUE
