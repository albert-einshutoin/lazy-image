# cmake-rs 0.1.57 overwrites CMAKE_C_FLAGS_RELEASE for Visual Studio
# with cc-rs flags after removing /O*. Restore Release optimization and
# assert policy at target level, without changing the selected CRT or ISA.
if(CMAKE_PROJECT_NAME STREQUAL "AOM" OR CMAKE_PROJECT_NAME STREQUAL "libavif")
  include_guard(GLOBAL)
  # Prefer size for the container and cold paths but keep intrinsics.
  add_compile_options("$<$<AND:$<CONFIG:Release>,$<COMPILE_LANG_AND_ID:C,MSVC>>:/O1;/Oi;/DNDEBUG>")
endif()

# Reduce container code size independently of the AV1 search kernels.
if(CMAKE_PROJECT_NAME STREQUAL "libavif")
  add_compile_options("$<$<AND:$<CONFIG:Release>,$<COMPILE_LANG_AND_ID:C,GNU,Clang,AppleClang>>:-Os;-fvisibility=hidden>")
endif()

if(CMAKE_PROJECT_NAME STREQUAL "AOM")
  # encode_avif supplies 8-bit planes and never requests noise synthesis
  # or quantization matrices. Keep SIMD, threading and all-intra search.
  set(CONFIG_AV1_HIGHBITDEPTH 0 CACHE STRING "" FORCE)
  set(CONFIG_DENOISE 0 CACHE STRING "" FORCE)
  set(CONFIG_QUANT_MATRIX 0 CACHE STRING "" FORCE)

  # libavif owns RGB conversion. Do not link the second libyuv copy
  # bundled for libaom's command-line tools.
  set(CONFIG_LIBYUV 0 CACHE STRING "" FORCE)

  # libavif exposes frame options but no per-block search callback.
  # Build one local translation unit from the pinned 3.15.3 source. Never
  # write to the Cargo registry or silently port this to another version.
  function(lazy_image_partition_search)
    set(original "${CMAKE_CURRENT_SOURCE_DIR}/av1/encoder/partition_search.c")
    file(READ "${original}" source)
    string(SHA256 digest "${source}")
    if(NOT digest STREQUAL "ae9008edbbe7fe5269dbffd277fd431afbd39247d2570fca83e8bba10e8ed09c")
      message(FATAL_ERROR "Review libaom partition search before changing the pinned source")
    endif()
    set(anchor "  // PARTITION_SPLIT search stage.")
    set(stop [=[
  // Preserve mandatory edge splits, lossless coding and the retry for a
  // valid partition. Compare the unsplit distortion per pixel with a bound
  // that tightens at finer quantizers. 4:4:4 protects more chroma detail.
  // In 4:2:0 limit this shortcut to the thorough preview search. Speed 6
  // already prunes aggressively, and larger frames need their full search.
  const int full_chroma = !cm->seq_params->subsampling_x &&
                          !cm->seq_params->subsampling_y;
  const int detailed_preview = cpi->speed == 4 && cm->width <= 512 &&
                               cm->height <= 512;
  const int qindex = cm->quant_params.base_qindex;
  const int limit = full_chroma ? AOMMIN(64, qindex / 2) : AOMMIN(96, qindex);
  if (cpi->oxcf.mode == ALLINTRA && num_planes == 3 &&
      (full_chroma || detailed_preview) && qindex > 0 && bsize >= BLOCK_8X8 &&
      !x->must_find_valid_partition && part_search_state.found_best_partition &&
      part_none_rd != INT64_MAX && best_rdc.dist >= 0 &&
      best_rdc.dist <= (int64_t)block_size_wide[bsize] * block_size_high[bsize] *
                           limit) {
    part_search_state.terminate_partition_search = 1;
    part_search_state.do_square_split = 0;
    part_search_state.do_rectangular_split = 0;
  }
]=])
    string(REPLACE "${anchor}" "${stop}${anchor}" patched "${source}")
    get_target_property(units aom_av1_encoder SOURCES)
    if(patched STREQUAL source OR NOT original IN_LIST units)
      message(FATAL_ERROR "Missing libaom partition search stage")
    endif()
    set(local "${CMAKE_CURRENT_BINARY_DIR}/lazy_partition_search.c")
    file(WRITE "${local}" "${patched}")
    list(REMOVE_ITEM units "${original}")
    set_property(TARGET aom_av1_encoder PROPERTY SOURCES "${units};${local}")
  endfunction()
  cmake_language(DEFER CALL lazy_image_partition_search)

  # Static model tables in headers otherwise survive in many MSVC objects.
  # Give the release linker separate COMDATs to discard and fold.
  add_compile_options(
    "$<$<COMPILE_LANG_AND_ID:C,MSVC>:/Gy;/Gw;/Zc:inline>"
    "$<$<COMPILE_LANG_AND_ID:C,GNU,Clang,AppleClang>:-Os;-fvisibility=hidden;-ffunction-sections;-fdata-sections>")

  # Prefer minimum size for cold AV1 paths. GCC gained -Oz in 12.
  # The hot translation units below still end in -O2 or -O3.
  add_compile_options(
    "$<$<COMPILE_LANG_AND_ID:C,Clang,AppleClang>:-Oz>"
    "$<$<AND:$<COMPILE_LANG_AND_ID:C,GNU>,$<VERSION_GREATER_EQUAL:$<C_COMPILER_VERSION>,12>>:-Oz>")

  # Intra prediction, transform search and block coding dominate stills.
  # Optimizing only the SIMD kernels leaves the scalar search slow on GCC.
  # ARM packages have less room for unrolling than the x86-64 builds.
  set(aom_still_opt -O2)
  if(CMAKE_HOST_SYSTEM_PROCESSOR MATCHES "^(x86_64|AMD64)$")
    set(aom_still_opt -O3)
  endif()
  file(GLOB aom_simd_kernels "av1/*/arm/*.c" "av1/*/x86/*.c"
       "aom_dsp/*/intrapred*.c")
  # Leave motion compensation and inter-only SIMD at the size setting.
  list(FILTER aom_simd_kernels EXCLUDE REGEX "(reconinter|highbd|warp_plane|obmc|motion|mcomp|temporal_filter|wedge|compound|interintra|convolve)")
  set_property(SOURCE ${aom_simd_kernels}
    aom_dsp/intrapred.c aom_dsp/quantize.c
    av1/common/idct.c av1/common/reconintra.c
    av1/encoder/av1_quantize.c av1/encoder/encodeframe.c
    av1/encoder/encodeframe_utils.c av1/encoder/encodemb.c
    av1/encoder/encodetxb.c av1/encoder/intra_mode_search.c
    av1/encoder/palette.c "${CMAKE_CURRENT_BINARY_DIR}/lazy_partition_search.c"
    av1/encoder/pickrst.c av1/encoder/rd.c
    av1/encoder/tx_search.c av1/encoder/txb_rdopt.c
    APPEND PROPERTY COMPILE_OPTIONS
      "$<$<COMPILE_LANG_AND_ID:C,GNU,Clang,AppleClang>:${aom_still_opt}>"
      "$<$<AND:$<CONFIG:Release>,$<COMPILE_LANG_AND_ID:C,MSVC>>:/O2>")
endif()
