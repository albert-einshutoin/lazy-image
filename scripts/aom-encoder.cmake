# cmake-rs also builds other libraries. Only specialize the AV1 encoder.
if(CMAKE_PROJECT_NAME STREQUAL "AOM")
  include_guard(GLOBAL)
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

  # Keep loop optimizations on the SIMD kernels used by still images.
  file(GLOB aom_simd_kernels "av1/*/arm/*.c" "av1/*/x86/*.c")
  if(aom_simd_kernels)
    set_property(SOURCE ${aom_simd_kernels} APPEND PROPERTY COMPILE_OPTIONS
      "$<$<COMPILE_LANG_AND_ID:C,GNU,Clang,AppleClang>:-O2>")
  endif()
endif()
