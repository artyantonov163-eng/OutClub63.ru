// The S3 publisher lock serializes this tool. Manual console changes must also be detected.
export async function activateChecked(cloud,base,candidate,verify){
 await cloud.assertBase(base);let activated=false;
 try {await cloud.activate(candidate);activated=true;await cloud.assertBase(candidate);await verify();}
 catch(error){
  const live=await cloud.live();
  if(live.id===candidate){await cloud.activate(base);await cloud.assertBase(base);error.rolledBack=true;}
  else if(!activated&&live.id===base)error.activationUncertain=true;
  // A third-party release is never rolled back by this publisher.
  throw error;
 }
}
