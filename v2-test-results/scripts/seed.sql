insert into "ssh-key"("sshKeyId","publicKey",name,description,"createdAt","privateKey","organizationId") values ('ssh_test',:'pub','deploy-key','Main key',now()::text,:'priv','org_dev');
insert into server("serverId",name,description,"ipAddress",port,username,"appName","createdAt","sshKeyId","organizationId","serverType","serverStatus") values ('srv_worker','worker-01','Remote worker','10.0.0.5',22,'root','worker-01-app',now()::text,'ssh_test','org_dev','deploy','active'),('srv_build','builder-01','Build server','10.0.0.6',22,'root','builder-01-app',now()::text,'ssh_test','org_dev','build','active');
insert into registry("registryId","registryName",username,password,"registryUrl","createdAt","imagePrefix","organizationId") values ('reg_test','ghcr','acme','token','ghcr.io',now()::text,'acme','org_dev');
insert into certificate("certificateId",name,"certificateData","privateKey","certificatePath","autoRenew","organizationId") values ('cert_test','acme-cert','-----BEGIN CERTIFICATE-----','-----BEGIN PRIVATE KEY-----','acme-cert',false,'org_dev');
insert into destination("destinationId",name,"accessKey","secretAccessKey",bucket,region,endpoint,provider,"organizationId","createdAt") values ('dest_test','s3-backups','AKIA','secret','acme-backups','us-east-1','https://s3.amazonaws.com','AWS','org_dev',now()::text);
insert into slack("slackId","webhookUrl",channel) values ('slack_test','https://hooks.slack.com/x','#alerts');
insert into notification("notificationId",name,"notificationType","createdAt","slackId","organizationId") values ('notif_test','slack-alerts','slack',now()::text,'slack_test','org_dev');
insert into sandbox("sandboxId",name,"organizationId",image,"deadlineAt","createdAt","expiresAt","status") values ('sbx_test','agent-sandbox','org_dev','node:22',now()+interval '1 hour',now(),now()+interval '30 min','running');
insert into deployment("deploymentId",title,status,"logPath","applicationId","createdAt","startedAt","finishedAt") values
 ('dep_1','Deploy: feat checkout','done','/tmp/x.log','jsm5cPDwDfH03E-d11DZI',now()::text,now()::text,now()::text),
 ('dep_2','Deploy: fix api crash','error','/tmp/y.log','c92jb737GDCb8bRCipaXg',now()::text,now()::text,now()::text),
 ('dep_3','Building main','running','/tmp/z.log','jsm5cPDwDfH03E-d11DZI',now()::text,now()::text,null);
insert into deployment("deploymentId",title,status,"logPath","composeId","createdAt","startedAt","finishedAt") values ('dep_4','Compose up','done','/tmp/w.log','uFapxUp8RxLlQmLO11CCB',now()::text,now()::text,now()::text);
