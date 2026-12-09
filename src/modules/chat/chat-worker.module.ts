import { Module } from '@nestjs/common';
import { ChatModule } from './chat.module.js';
import { ChatProcessor } from './chat.processor.js';

/** Handles Meta webhook calls and sends replies. Loaded by WorkersModule. */
@Module({ imports: [ChatModule], providers: [ChatProcessor] })
export class ChatWorkerModule {}
