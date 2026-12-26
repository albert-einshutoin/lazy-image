# cmake-rs also builds other libraries. Only specialize the AV1 encoder.
if(CMAKE_PROJECT_NAME STREQUAL "AOM")
  # encode_avif supplies 8-bit planes and never requests noise synthesis
  # or quantization matrices. Keep SIMD, threading and all-intra search.
  set(CONFIG_AV1_HIGHBITDEPTH 0 CACHE STRING "" FORCE)
  set(CONFIG_DENOISE 0 CACHE STRING "" FORCE)
  set(CONFIG_QUANT_MATRIX 0 CACHE STRING "" FORCE)
endif()
