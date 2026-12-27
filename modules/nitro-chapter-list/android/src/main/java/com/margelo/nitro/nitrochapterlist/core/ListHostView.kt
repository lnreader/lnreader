package com.margelo.nitro.nitrochapterlist.core

import android.annotation.SuppressLint
import android.view.View
import android.widget.FrameLayout
import androidx.recyclerview.widget.RecyclerView
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import com.facebook.react.bridge.WritableNativeMap
import com.facebook.react.uimanager.PixelUtil
import com.facebook.react.uimanager.StateWrapper
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.events.Event
import com.facebook.react.views.scroll.ScrollEvent
import com.facebook.react.views.scroll.ScrollEventType
import com.facebook.react.views.swiperefresh.ReactSwipeRefreshLayout
import kotlin.math.roundToInt

/**
 * Generic host for a native list in React Native: SwipeRefreshLayout >
 * [ListRecyclerView], with the React child as the header item (position 0),
 * [ListFastScroller] over the rows, gated ScrollView-shaped scroll events,
 * range requests for unloaded rows, and scroll commands.
 *
 * Subclasses supply the adapter (the header item at position 0 when
 * [headerCount] is 1, then rows of [rowHeight] px; rows from position 0 when
 * headerless) and their own row events.
 */
@SuppressLint("ViewConstructor")
abstract class ListHostView(
  protected val reactContext: ThemedReactContext,
  rowHeight: Int,
  emitsScrollEvents: Boolean = true,
) : FrameLayout(reactContext) {
  val header = HeaderContainer(reactContext)
  protected val recyclerView = ListRecyclerView(reactContext, header, rowHeight)
  private val swipeRefresh = ReactSwipeRefreshLayout(reactContext)
  private val fastScroller = ListFastScroller(recyclerView)
  private val scrollGate = ScrollEventGate()
  private val rangeRequester = RangeRequester()

  /** False: no `topScroll` events at all (JS doesn't listen). */
  protected var emitsScrollEvents: Boolean = emitsScrollEvents
    set(value) {
      field = value
      scrollGate.reset()
    }

  // False while FrameLayout's constructor runs, before our fields exist.
  private var initialized = false
  private var layoutPosted = false
  private val measureAndLayout = Runnable {
    layoutPosted = false
    measure(
      MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
      MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY),
    )
    layout(left, top, right, bottom)
  }

  private var layoutScrollPosted = false
  private val dispatchLayoutScroll = Runnable {
    layoutScrollPosted = false
    dispatchScroll()
  }

  init {
    swipeRefresh.addView(recyclerView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    addView(swipeRefresh, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    swipeRefresh.setOnRefreshListener { dispatch(ListEvent.REFRESH, Arguments.createMap()) }
    recyclerView.addOnScrollListener(
      object : RecyclerView.OnScrollListener() {
        // Also called with 0, 0 after a layout changes the visible range.
        override fun onScrolled(recyclerView: RecyclerView, dx: Int, dy: Int) {
          // 0, 0 comes from inside a layout pass, where a scroll event would let
          // Reanimated mount a header resize mid-layout: send it after the pass.
          if (dx != 0 || dy != 0) {
            dispatchScroll()
          } else if (!layoutScrollPosted) {
            layoutScrollPosted = true
            post(dispatchLayoutScroll)
          }
          reportHeaderTop()
          onVisibleRangeChanged()
        }

        override fun onScrollStateChanged(recyclerView: RecyclerView, newState: Int) = reportHeaderTop()
      },
    )
    // A jump within the header moves it in a layout pass that never calls onScrolled.
    recyclerView.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> reportHeaderTop() }
    // Not posted: after a system cancel, the first the list hears of it can be the
    // cancel Gesture Handler's root view makes up right before the next touch down.
    // The new position has to be queued before that press measures its area.
    // A jump that isn't laid out yet is reported by the layout listener above.
    fastScroller.onDragEnd = { if (!recyclerView.isLayoutRequested) reportHeaderTop() }
    header.onContentHeightChanged = { onContentChanged() }
    initialized = true
  }

  protected fun attachAdapter(adapter: RecyclerView.Adapter<*>) {
    recyclerView.adapter = adapter
  }

  // RN lays this view out from Yoga and swallows requestLayout from native
  // children, so run their measure/layout pass ourselves on the next frame.
  override fun requestLayout() {
    super.requestLayout()
    if (initialized && !layoutPosted) {
      layoutPosted = true
      post(measureAndLayout)
    }
  }

  fun setHeaderChild(child: View?) {
    header.setReactChild(child)
  }

  /** 1 when position 0 is the header item, 0 when headerless. */
  val headerCount: Int
    get() = recyclerView.headerCount

  /**
   * Headerless lists have no header item: rows start at position 0 and the
   * header's height never counts. The adapter must switch along with this.
   */
  protected fun setHasHeader(value: Boolean) {
    val count = if (value) 1 else 0
    if (recyclerView.metrics.headerCount == count) return
    recyclerView.metrics.headerCount = count
    onContentChanged()
  }

  protected var rowHeight: Int
    get() = recyclerView.rowHeight
    set(value) {
      if (recyclerView.rowHeight == value) return
      recyclerView.rowHeight = value
      onContentChanged()
    }

  // --- Header position ---

  /** Fabric state of this view, read by its shadow node (`LNChapterListViewShadowNode`). */
  var stateWrapper: StateWrapper? = null
    set(value) {
      field = value
      reportHeaderTop()
    }

  private var reportedHeaderTop = 0

  /**
   * Tells Fabric where the header is on screen, for `measure()` and Pressable's
   * press area. A press on the header can't start while the list is moving or its
   * thumb is held, so wait until that ends: one shadow tree commit per scroll
   * instead of one per frame.
   */
  private fun reportHeaderTop() {
    if (recyclerView.scrollState != RecyclerView.SCROLL_STATE_IDLE || fastScroller.isDragging) return
    val wrapper = stateWrapper ?: return
    val top = recyclerView.headerTop
    if (top == reportedHeaderTop) return
    reportedHeaderTop = top
    wrapper.updateState(
      WritableNativeMap().apply {
        putDouble("headerTop", PixelUtil.toDIPFromPixel(top.toFloat()).toDouble())
      },
    )
  }

  // --- Props ---

  protected fun setListColors(
    thumb: Int,
    pressedThumb: Int,
    refreshIndicator: Int,
    refreshBackground: Int,
  ) {
    fastScroller.setColors(thumb, pressedThumb)
    swipeRefresh.setColorSchemeColors(refreshIndicator)
    swipeRefresh.setProgressBackgroundColorSchemeColor(refreshBackground)
  }

  fun setRefreshing(value: Boolean) {
    swipeRefresh.isRefreshing = value
  }

  protected fun setRefreshEnabled(enabled: Boolean) {
    swipeRefresh.isEnabled = enabled
  }

  protected fun setOnRefreshListener(listener: () -> Unit) {
    swipeRefresh.setOnRefreshListener(listener)
  }

  fun setRefreshOffset(dp: Float) {
    swipeRefresh.setProgressViewOffset(dp)
  }

  fun setContentPaddingTop(dp: Float) {
    val px = toPx(dp)
    if (recyclerView.paddingTop == px) return
    recyclerView.setPadding(0, px, 0, recyclerView.paddingBottom)
    onContentChanged()
  }

  fun setContentPaddingBottom(dp: Float) {
    val px = toPx(dp)
    if (recyclerView.paddingBottom == px) return
    recyclerView.setPadding(0, recyclerView.paddingTop, 0, px)
    onContentChanged()
  }

  var fastScrollTopInset: Float = 0f
    set(dp) {
      field = dp
      fastScroller.topInset = toPx(dp)
      fastScroller.onContentChanged()
    }

  fun setFastScrollEnabled(enabled: Boolean) {
    fastScroller.enabled = enabled
  }

  var fastScrollBottomInset: Float = 0f
    set(dp) {
      field = dp
      fastScroller.bottomInset = toPx(dp)
      fastScroller.onContentChanged()
    }

  var batchSize: Int
    get() = rangeRequester.batchSize
    set(value) {
      rangeRequester.batchSize = value
    }

  /** Scroll events go out on every change up to this offset (dp); negative: always. */
  fun setScrollEventMaxOffset(dp: Float) {
    scrollGate.continuousUntil = if (dp < 0f) -1f else PixelUtil.toPixelFromDIP(dp)
    scrollGate.reset()
  }

  /** Past the max offset, scroll events only go out when crossing one of these (dp). */
  fun setScrollEventThresholds(dp: FloatArray) {
    scrollGate.thresholds = FloatArray(dp.size) { PixelUtil.toPixelFromDIP(dp[it]) }
    scrollGate.reset()
  }

  // --- Commands ---

  fun scrollToIndex(index: Int, animated: Boolean, viewPosition: Float) {
    recyclerView.scrollToOffset(recyclerView.offsetForIndex(index, viewPosition), animated)
  }

  fun scrollToOffset(offsetDp: Float, animated: Boolean) {
    recyclerView.scrollToOffset(toPx(offsetDp), animated)
  }

  // --- For subclasses ---

  /**
   * Call when a placeholder row binds; asks JS for its batch once.
   *
   * Rows bind while RecyclerView lays out, and Reanimated answers an event sent
   * on the UI thread by running Fabric's pending mounts right there. A header
   * resized in the middle of that pass leaves the list scrolled past it, so
   * send the request once the pass is over. If the list was replaced by then,
   * drop it: the new list's placeholders ask for themselves.
   */
  protected fun requestRangeFor(
    position: Int,
    count: Int,
    generation: Int,
    currentGeneration: () -> Int?,
  ) {
    val range = rangeRequester.onPlaceholderBound(position, count, generation) ?: return
    post {
      if (currentGeneration() != generation) return@post
      dispatch(
        ListEvent.REQUEST_RANGE,
        Arguments.createMap().apply {
          putInt("start", range.first)
          putInt("end", range.last)
        },
      )
    }
  }

  /** Called after every scroll, and after layouts that change the visible rows. */
  protected open fun onVisibleRangeChanged() {}

  /** First and last (partly) visible row indices (header excluded), or -1. */
  protected fun firstVisibleRow(): Int = recyclerView.firstVisibleRow()

  protected fun lastVisibleRow(): Int = recyclerView.lastVisibleRow()

  /** Call when the row count or anything else affecting scroll metrics changes. */
  protected fun onContentChanged() {
    fastScroller.onContentChanged()
    dispatchScroll()
  }

  private val surfaceId: Int
    get() = UIManagerHelper.getSurfaceId(this)

  private fun dispatchEvent(event: Event<*>) {
    UIManagerHelper.getEventDispatcher(reactContext)?.dispatchEvent(event)
  }

  protected fun dispatch(name: String, data: WritableMap) {
    if (id == NO_ID) return
    dispatchEvent(ListEvent(surfaceId, id, name, data))
  }

  /** ScrollView-shaped `topScroll`, which Reanimated handles on the UI thread. */
  private fun dispatchScroll() {
    if (!emitsScrollEvents || id == NO_ID) return
    val offset = recyclerView.computeVerticalScrollOffset()
    if (!scrollGate.shouldSend(offset)) return
    removeCallbacks(dispatchLayoutScroll)
    layoutScrollPosted = false
    dispatchEvent(
      ScrollEvent.obtain(
        surfaceId,
        id,
        ScrollEventType.SCROLL,
        0f,
        offset.toFloat(),
        0f,
        0f,
        recyclerView.width,
        recyclerView.contentHeight,
        recyclerView.width,
        recyclerView.height,
      ),
    )
  }

  private fun toPx(dp: Float) = PixelUtil.toPixelFromDIP(dp).roundToInt()
}
