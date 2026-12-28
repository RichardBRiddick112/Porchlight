#include <windows.h>
#include <stdio.h>
#include <string.h>
static int has(const char*a,const char*b){return strstr(a,b)!=0;}
static int ex(const char*p){return GetFileAttributesA(p)!=INVALID_FILE_ATTRIBUTES;}
static void cat(const char*p){FILE*f=fopen(p,"r");char b[500];if(!f){puts("");return;}while(fgets(b,500,f))fputs(b,stdout);fclose(f);}
int main(int c,char**v){char me[MAX_PATH];GetModuleFileNameA(0,me,MAX_PATH);char*n=strrchr(me,'\\')+1;char*l=GetCommandLineA();
 FILE*g=fopen("C:\\fake\\log.txt","a");fprintf(g,"%s | %s\n",n,l);fclose(g);
 
 
 if(!_stricmp(n,"docker.exe")){
  if(has(l,"version --format")){if(ex("C:\\fake\\asleep"))return 1;puts("linux");return 0;}
  if(has(l,"container inspect")){if(!ex("C:\\fake\\c_project"))return 1;if(has(l,"working_dir"))cat("C:\\fake\\c_dir");else if(has(l,"config_files"))cat("C:\\fake\\c_files");else if(has(l,"-f"))cat("C:\\fake\\c_project");return 0;}
  if(has(l,"volume ls")){if(ex("C:\\fake\\vols"))cat("C:\\fake\\vols");return 0;}
  if(has(l,"volume inspect")){cat("C:\\fake\\v_project");return 0;}
  if(has(l," build")&&ex("C:\\fake\\nobuild"))return 1;return 0;}
 if(!_stricmp(n,"choice.exe"))return ex("C:\\fake\\no")?2:1;
 return 0;}
