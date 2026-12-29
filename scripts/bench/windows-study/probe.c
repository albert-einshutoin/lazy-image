#include <avif/avif.h>
#include <stdio.h>
#include <stdlib.h>
#include <fcntl.h>
#include <io.h>
#include <windows.h>

// Isolate the codec on bounded RGB thumbnails, excluding I/O, color conversion and Node.
int main(int argc, char **argv) {
    if (argc != 5) return 1;
    int w = atoi(argv[1]), h = atoi(argv[2]);
    if (w <= 0 || w > 1024 || h <= 0 || h > 1024) return 2;
    _setmode(_fileno(stdin), _O_BINARY);
    _setmode(_fileno(stdout), _O_BINARY);
    unsigned char *buf = malloc(w*h*3);
    if (!buf || fread(buf,3,w*h,stdin) != (size_t)(w*h)) return 3;
    avifImage *img = avifImageCreate(w,h,8,w<=256 && h<=256 ? AVIF_PIXEL_FORMAT_YUV444 : AVIF_PIXEL_FORMAT_YUV420);
    if (!img) return 4;
    img->colorPrimaries=AVIF_COLOR_PRIMARIES_BT709;
    img->transferCharacteristics=AVIF_TRANSFER_CHARACTERISTICS_SRGB;
    img->matrixCoefficients=AVIF_MATRIX_COEFFICIENTS_BT601;
    img->yuvRange=AVIF_RANGE_FULL;
    avifRGBImage rgb;
    avifRGBImageSetDefaults(&rgb,img);
    rgb.format=AVIF_RGB_FORMAT_RGB;
    rgb.rowBytes=w*3;
    rgb.pixels=buf;
    if (avifImageRGBToYUV(img,&rgb)!=AVIF_RESULT_OK) return 5;
    avifEncoder *e = avifEncoderCreate();
    if (!e) return 6;
    e->speed=atoi(argv[3]);
    e->quality=60;
    e->maxThreads=atoi(argv[4]);
    LARGE_INTEGER freq,start,end;
    avifRWData out = AVIF_DATA_EMPTY;
    if (!QueryPerformanceFrequency(&freq) || !QueryPerformanceCounter(&start)) return 7;
    if (avifEncoderWrite(e,img,&out)!=AVIF_RESULT_OK || !QueryPerformanceCounter(&end)) return 8;
    double ms=(end.QuadPart-start.QuadPart)*1000.0/freq.QuadPart;
    if (!out.size || fwrite(&ms,sizeof(ms),1,stdout)!=1 || fwrite(out.data,1,out.size,stdout)!=out.size) return 9;
    avifRWDataFree(&out);
    avifEncoderDestroy(e);
    avifImageDestroy(img);
    free(buf);
    return 0;
}
