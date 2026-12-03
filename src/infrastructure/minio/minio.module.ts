import { Global, Module } from '@nestjs/common';
import { MinioService } from './minio.service.js';
import { PublicImagesService } from '../images/public-images.service.js';

@Global()
@Module({
  providers: [MinioService, PublicImagesService],
  exports: [MinioService, PublicImagesService],
})
export class MinioModule {}
