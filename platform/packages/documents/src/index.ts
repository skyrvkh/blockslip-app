import {
  CreateBucketCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export type ObjectStorageConfig = Readonly<{
  endpoint: string;
  publicEndpoint?: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
}>;

export type UploadAuthorization = Readonly<{
  url: string;
  expiresInSeconds: number;
  requiredHeaders: Readonly<Record<string, string>>;
}>;

export type DownloadAuthorization = Readonly<{ url:string; expiresInSeconds:number }>;

export class PrivateObjectStorage {
  public readonly bucket: string;
  private readonly client: S3Client;
  private readonly signingClient: S3Client;

  public constructor(config: ObjectStorageConfig) {
    this.bucket = config.bucket;
    this.client = new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      forcePathStyle: true,
      credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    });
    this.signingClient = config.publicEndpoint && config.publicEndpoint !== config.endpoint
      ? new S3Client({
          endpoint: config.publicEndpoint,
          region: config.region,
          forcePathStyle: true,
          credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
        })
      : this.client;
  }

  public async ensureBucket(): Promise<void> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch {
      try {
        await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
      } catch (error) {
        await this.client.send(new HeadBucketCommand({ Bucket: this.bucket })).catch(() => Promise.reject(error));
      }
    }
  }

  public async healthcheck(): Promise<void> {
    await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
  }

  public async authorizeUpload(input: {
    key: string;
    contentType: string;
    contentLength: number;
    sha256Hex: string;
    expiresInSeconds: number;
  }): Promise<UploadAuthorization> {
    const checksum = Buffer.from(input.sha256Hex, "hex").toString("base64");
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: input.key,
      ContentType: input.contentType,
      ContentLength: input.contentLength,
      ChecksumSHA256: checksum,
      ServerSideEncryption: "AES256",
    });
    return {
      url: await getSignedUrl(this.signingClient, command, { expiresIn: input.expiresInSeconds }),
      expiresInSeconds: input.expiresInSeconds,
      requiredHeaders: {
        "content-type": input.contentType,
        "x-amz-checksum-sha256": checksum,
        "x-amz-server-side-encryption": "AES256",
      },
    };
  }

  public async inspect(key: string): Promise<{
    size: number;
    contentType: string | null;
    checksumSha256: string | null;
    serverSideEncryption: string | null;
  }> {
    const result = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key, ChecksumMode: "ENABLED" }));
    return {
      size: result.ContentLength ?? 0,
      contentType: result.ContentType ?? null,
      checksumSha256: result.ChecksumSHA256 ?? null,
      serverSideEncryption: result.ServerSideEncryption ?? null,
    };
  }

  public async read(key: string): Promise<Uint8Array> {
    const result = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key, ChecksumMode: "ENABLED" }));
    if (!result.Body) throw new Error("OBJECT_BODY_MISSING");
    return result.Body.transformToByteArray();
  }

  public async write(input:{key:string;body:Uint8Array;contentType:string;sha256Hex:string}):Promise<void>{
    await this.client.send(new PutObjectCommand({Bucket:this.bucket,Key:input.key,Body:input.body,ContentType:input.contentType,ChecksumSHA256:Buffer.from(input.sha256Hex,"hex").toString("base64"),ServerSideEncryption:"AES256"}));
  }

  public async authorizeDownload(key:string,expiresInSeconds=300):Promise<DownloadAuthorization>{
    return{url:await getSignedUrl(this.signingClient,new GetObjectCommand({Bucket:this.bucket,Key:key,ChecksumMode:"ENABLED"}),{expiresIn:expiresInSeconds}),expiresInSeconds};
  }
}
