import { Global, Module } from '@nestjs/common';
import { MalwareScanner } from './malware-scanner.service.js';

@Global()
@Module({ providers: [MalwareScanner], exports: [MalwareScanner] })
export class ScannerModule {}
