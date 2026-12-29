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
  set_property(SOURCE ${aom_simd_kernels}
    aom_dsp/intrapred.c aom_dsp/quantize.c
    av1/common/idct.c av1/common/reconintra.c
    av1/encoder/av1_quantize.c av1/encoder/encodeframe.c
    av1/encoder/encodeframe_utils.c av1/encoder/encodemb.c
    av1/encoder/encodetxb.c av1/encoder/intra_mode_search.c
    av1/encoder/palette.c av1/encoder/partition_search.c
    av1/encoder/pickrst.c av1/encoder/rd.c av1/encoder/rdopt.c
    av1/encoder/tx_search.c av1/encoder/txb_rdopt.c
    APPEND PROPERTY COMPILE_OPTIONS
      "$<$<COMPILE_LANG_AND_ID:C,GNU,Clang,AppleClang>:${aom_still_opt}>"
      "$<$<AND:$<CONFIG:Release>,$<COMPILE_LANG_AND_ID:C,MSVC>>:/O2>")
endif()
