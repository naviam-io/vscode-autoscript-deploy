/// <reference path="./nashorn.d.ts" />

var runtimeGlobals = Function('return this')() as {
    javaType?: <T>(className: string) => T;
};

runtimeGlobals.javaType = function javaType<T>(className: string): T {
    return Java.type<any>(className) as T;
};
